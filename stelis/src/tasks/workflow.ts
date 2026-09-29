import type { AttachmentWriter } from "../bots/attachment-store.js";
// `defineWorkflow`: steps as plain awaits rather than a state machine. Each
// `execute` in the handler is a Run of the reserved `stelis.workflow.step` task.

import type { z } from "zod";
import type { CronTrigger } from "./cron.js";
import type { Envelope, EventKind, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, PendingCommand, TriggerDef } from "../event-store/command.js";
import type { BoundTasks } from "./runtime.js";
import type { DispatchMetadata, TaskDef } from "./task.js";
import type { TaskOutcome } from "./task-service.js";

export type WorkflowTrigger = TriggerDef | CronTrigger;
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
  // An import cycle leaves a trigger undefined at definition time.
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

// The origin stamped on everything a workflow instance dispatches or emits.
export const WORKFLOW_ORIGIN_PREFIX = "workflow:";

export function workflowOrigin(name: string): string {
  return `${WORKFLOW_ORIGIN_PREFIX}${name}`;
}

// The only place a dead instance's name survives in the log.
export function workflowNameFromOrigin(origin: string): string | undefined {
  return origin.startsWith(WORKFLOW_ORIGIN_PREFIX)
    ? origin.slice(WORKFLOW_ORIGIN_PREFIX.length)
    : undefined;
}

// One shell string, or a function of the step's task id. The host mints the id
// and resolves the function before dispatch.
export type StepCommand = string | ((step: { taskId: string }) => string | Promise<string>);

export type StepResult<Shape extends z.ZodRawShape | undefined> = Shape extends z.ZodRawShape
  ? z.infer<z.ZodObject<Shape>>
  : { exitCode: number };

export interface ExecuteSpec<Shape extends z.ZodRawShape | undefined = undefined> {
  command: StepCommand;
  // Relative to the project root, or absolute.
  cwd?: string;
  // Present: the process reports `stelis success --data` matching this shape, and
  // exiting without reporting fails the step. Absent: the exit code is the outcome.
  result?: Shape;
  // Reopens the finished step for a human (`claude --resume` against the session
  // id `command` assigned), in the step's own terminal and cwd. The resolved
  // command is recorded with the step so it survives pruning and restarts.
  reopen?: StepCommand;
}

export type Execute = <Shape extends z.ZodRawShape | undefined = undefined>(
  spec: ExecuteSpec<Shape>,
) => Promise<StepResult<Shape>>;

// What a rejected `await execute(...)` throws; uncaught, it fails the instance.
export class WorkflowStepFailure extends Error {
  readonly taskId: string;
  readonly data: Record<string, unknown>;

  constructor(taskId: string, data: Record<string, unknown>) {
    super(`Workflow step ${taskId} failed${describeFailure(data)}.`);
    this.name = "WorkflowStepFailure";
    this.taskId = taskId;
    this.data = data;
  }
}

function describeFailure(data: Record<string, unknown>): string {
  if (typeof data["reason"] === "string") return `: ${data["reason"]}`;
  if (typeof data["exitCode"] === "number") return ` with exit code ${data["exitCode"]}`;
  return "";
}

// Appends an event carrying the instance's lineage, as the injected `tasks` do.
export type WorkflowEmit = (pending: PendingEvent) => Promise<Envelope>;

export interface WorkflowSend {
  <Payload>(
    command: PendingCommand<Payload>,
    options?: { await?: false },
  ): Promise<Envelope<Payload>>;
  (command: PendingCommand, options: { await: true }): Promise<CommandOutcome>;
}

export interface FoldOptions {
  // Defaults to every type.
  types?: readonly (TriggerDef | string)[];
  // Defaults to events only.
  kinds?: EventKind[];
}

// Folds the server's own log through a reducer, the one a UI's `useProjection`
// folds with, so a handler decides on the state the UI shows.
export type Fold = <State>(
  reducer: (state: State, event: Envelope) => State,
  initial: State,
  options?: FoldOptions,
) => Promise<State>;

// A JSON object returned by a handler or workflow. Command outcomes retain it
// in memory; workflows also record it in `stelis.WorkflowSucceeded`.
export type WorkflowResult = Record<string, unknown>;

export interface WorkflowContext<
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
> extends HandlerContext<Tasks> {
  execute: Execute;
  workflowId: string;
}

export interface WorkflowSpec<
  Trigger extends WorkflowTriggers,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
> {
  name: string;
  // One or more events, commands, or schedules that start an instance.
  trigger: Trigger;
  // Defaults to one running instance and queued overlapping triggers.
  concurrency?: WorkflowConcurrency;
  handler: (
    event: Envelope<TriggerPayload<Trigger>>,
    ctx: WorkflowContext<Tasks>,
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
export function defineWorkflow<
  Trigger extends WorkflowTriggers,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
>(spec: WorkflowSpec<Trigger, Tasks>): WorkflowDef {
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

// The origin stamped on everything a handler appends.
export const HANDLER_ORIGIN_PREFIX = "handler:";

export function handlerOrigin(trigger: string): string {
  return `${HANDLER_ORIGIN_PREFIX}${trigger}`;
}

export interface HandlerContext<Tasks extends Record<string, TaskDef> = Record<string, TaskDef>> {
  attachments?: AttachmentWriter;
  fold: Fold;
  emit: WorkflowEmit;
  // Sends through the local router with the caller's lineage and shutdown signal.
  send: WorkflowSend;
  // `config.tasks`, bound to the trigger's lineage.
  tasks: BoundTasks<Tasks>;
  // Aborts on shutdown or workflow replacement; handlers must await cleanup before returning.
  signal: AbortSignal;
}

export interface HandlerSpec<
  Trigger extends TriggerDef,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
> {
  trigger: Trigger;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: HandlerContext<Tasks>,
  ) => Promise<void | WorkflowResult>;
}

export interface HandlerDef {
  readonly trigger: TriggerDef;
  readonly handler: (command: Envelope, ctx: HandlerContext) => Promise<void | WorkflowResult>;
}

/**
 * A handler with no instance: one decision and its appends, listed nowhere.
 * On a command trigger, a throw before the first append answers it with
 * `stelis.CommandRejected`, as a workflow's does; a command still takes exactly
 * one handler. On an event trigger several handlers may react to the same
 * event, and a throw records nothing, since there is no sender to answer.
 */
export function defineHandler<
  Trigger extends TriggerDef,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
>(spec: HandlerSpec<Trigger, Tasks>): HandlerDef {
  return { trigger: spec.trigger, handler: spec.handler as HandlerDef["handler"] };
}

// One step, as the router hands it to the process side.
export interface StepRun {
  workflowId: string;
  workflow: string;
  command: StepCommand;
  cwd?: string;
  // Built from `ExecuteSpec.result`.
  result?: z.ZodObject;
  reopen?: StepCommand;
  lineage: DispatchMetadata;
}

export interface StepRunOptions {
  // Aborting kills the step's process; the run is failed either way.
  signal?: AbortSignal;
  onDispatched?(taskId: string): void;
}

// The seam to the process side, so router tests need no PTY.
export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<{ taskId: string; outcome: TaskOutcome }>;
}
