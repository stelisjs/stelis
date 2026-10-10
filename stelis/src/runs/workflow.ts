import type { AttachmentWriter } from "../bots/attachment-store.js";
import type { z } from "zod";
import type { CronTrigger } from "./cron.js";
import type { Envelope, EventKind, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, EntryDef, PendingCommand } from "../event-store/command.js";
import type { RunOutcome } from "./run-service.js";

export type WorkflowTrigger = EntryDef | CronTrigger;
export type WorkflowTriggers = WorkflowTrigger | readonly WorkflowTrigger[];
export interface WorkflowConcurrency {
  limit?: number;
  onOverlap?: "queue" | "restart" | "ignore";
}

type TriggerPayload<T extends WorkflowTriggers> = T extends readonly WorkflowTrigger[]
  ? z.infer<T[number]["schema"]>
  : T extends WorkflowTrigger
    ? z.infer<T["schema"]>
    : never;

export function workflowTriggers(def: { trigger: WorkflowTriggers }): readonly WorkflowTrigger[] {
  return Array.isArray(def.trigger) ? def.trigger : [def.trigger as WorkflowTrigger];
}

export function validateWorkflow(def: Pick<WorkflowDef, "name" | "trigger" | "concurrency">): void {
  if ("maxConcurrent" in def)
    throw new TypeError(
      `Workflow "${def.name}" does not accept maxConcurrent; set concurrency.limit.`,
    );
  const triggers = workflowTriggers(def);
  if (triggers.length === 0)
    throw new TypeError(`Workflow "${def.name}" needs at least one trigger.`);
  const missing = triggers.findIndex((trigger) => typeof trigger?.kind !== "string");
  if (missing !== -1)
    throw new TypeError(
      `Workflow "${def.name}" trigger ${missing} is not an event, command, or cron trigger.`,
    );
  const keys = triggers.map((trigger) =>
    trigger.kind === "cron" ? `cron:${trigger.expression}` : `${trigger.kind}:${trigger.name}`,
  );
  if (new Set(keys).size !== keys.length)
    throw new TypeError(`Workflow "${def.name}" has duplicate triggers.`);
  const { limit = 1, onOverlap = "queue" } = def.concurrency ?? {};
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1))
    throw new TypeError(
      `Workflow "${def.name}" concurrency.limit must be a positive integer or Infinity.`,
    );
  if (!["queue", "restart", "ignore"].includes(onOverlap))
    throw new TypeError(
      `Workflow "${def.name}" concurrency.onOverlap must be queue, restart, or ignore.`,
    );
  if (onOverlap === "restart" && limit !== 1)
    throw new TypeError(`Workflow "${def.name}" restart requires concurrency.limit: 1.`);
}

export interface Lineage {
  origin: string;
  workflowId?: string;
  causationId?: string;
  correlationId?: string;
}

export const WORKFLOW_ORIGIN_PREFIX = "workflow:";

export function workflowOrigin(name: string): string {
  return `${WORKFLOW_ORIGIN_PREFIX}${name}`;
}

export function workflowNameFromOrigin(origin: string): string | undefined {
  return origin.startsWith(WORKFLOW_ORIGIN_PREFIX)
    ? origin.slice(WORKFLOW_ORIGIN_PREFIX.length)
    : undefined;
}

export type StepCommand = string | ((step: { runId: string }) => string | Promise<string>);

export type StepResult<Shape extends z.ZodRawShape | undefined> = Shape extends z.ZodRawShape
  ? z.infer<z.ZodObject<Shape>>
  : { exitCode: number };

export interface ExecuteSpec<Shape extends z.ZodRawShape | undefined = undefined> {
  command: StepCommand;
  cwd?: string;
  result?: Shape;
  reopen?: StepCommand;
}

export type Execute = <Shape extends z.ZodRawShape | undefined = undefined>(
  spec: ExecuteSpec<Shape>,
) => Promise<StepResult<Shape>>;

export class WorkflowStepFailure extends Error {
  readonly runId: string;
  readonly data: Record<string, unknown>;

  constructor(runId: string, data: Record<string, unknown>) {
    super(`Workflow step ${runId} failed${describeFailure(data)}.`);
    this.name = "WorkflowStepFailure";
    this.runId = runId;
    this.data = data;
  }
}

function describeFailure(data: Record<string, unknown>): string {
  if (typeof data["reason"] === "string") return `: ${data["reason"]}`;
  if (typeof data["exitCode"] === "number") return ` with exit code ${data["exitCode"]}`;
  return "";
}

export type WorkflowEmit = (pending: PendingEvent) => Promise<Envelope>;

export interface WorkflowSend {
  <Payload>(
    command: PendingCommand<Payload>,
    options?: { await?: false },
  ): Promise<Envelope<Payload>>;
  (command: PendingCommand, options: { await: true }): Promise<CommandOutcome>;
}

export interface FoldOptions {
  types?: readonly (EntryDef | string)[];
  kinds?: EventKind[];
}

export type Fold = <State>(
  reducer: (state: State, event: Envelope) => State,
  initial: State,
  options?: FoldOptions,
) => Promise<State>;

export type WorkflowResult = Record<string, unknown>;

export interface WorkflowContext extends HandlerContext {
  execute: Execute;
  workflowId: string;
}

export interface WorkflowSpec<Trigger extends WorkflowTriggers> {
  name: string;
  trigger: Trigger;
  concurrency?: WorkflowConcurrency;
  handler: (
    event: Envelope<TriggerPayload<Trigger>>,
    ctx: WorkflowContext,
  ) => Promise<void | WorkflowResult>;
}

export interface WorkflowDef {
  readonly name: string;
  readonly trigger: WorkflowTriggers;
  readonly concurrency?: WorkflowConcurrency;
  readonly handler: (event: Envelope, ctx: WorkflowContext) => Promise<void | WorkflowResult>;
}

/**
 * Instances are memory-only: a restart abandons whatever was awaiting, and a
 * human re-triggers.
 */
export function defineWorkflow<Trigger extends WorkflowTriggers>(
  spec: WorkflowSpec<Trigger>,
): WorkflowDef {
  validateWorkflow(spec);
  return {
    name: spec.name,
    trigger: spec.trigger,
    concurrency: {
      limit: spec.concurrency?.limit ?? 1,
      onOverlap: spec.concurrency?.onOverlap ?? "queue",
    },
    handler: spec.handler as WorkflowDef["handler"],
  };
}

export const HANDLER_ORIGIN_PREFIX = "handler:";

export function handlerOrigin(trigger: string): string {
  return `${HANDLER_ORIGIN_PREFIX}${trigger}`;
}

export interface HandlerContext {
  attachments?: AttachmentWriter;
  fold: Fold;
  emit: WorkflowEmit;
  send: WorkflowSend;
  signal: AbortSignal;
}

export interface HandlerSpec<Trigger extends EntryDef> {
  trigger: Trigger;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: HandlerContext,
  ) => Promise<void | WorkflowResult>;
}

export interface HandlerDef {
  readonly trigger: EntryDef;
  readonly handler: (command: Envelope, ctx: HandlerContext) => Promise<void | WorkflowResult>;
}

/**
 * A handler with no instance: one decision and its appends, listed nowhere.
 * On a command trigger, a throw before the first append answers it with
 * `stelis.CommandRejected`, as a workflow's does; a command still takes exactly
 * one handler. On an event trigger several handlers may react to the same
 * event, and a throw records nothing, since there is no sender to answer.
 */
export function defineHandler<Trigger extends EntryDef>(spec: HandlerSpec<Trigger>): HandlerDef {
  return { trigger: spec.trigger, handler: spec.handler as HandlerDef["handler"] };
}

export interface StepRun {
  workflowId: string;
  workflow: string;
  command: StepCommand;
  cwd?: string;
  result?: z.ZodObject;
  reopen?: StepCommand;
  lineage: Lineage;
}

export interface StepRunOptions {
  signal?: AbortSignal;
  onStarted?(runId: string): void;
}

export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<{ runId: string; outcome: RunOutcome }>;
}
