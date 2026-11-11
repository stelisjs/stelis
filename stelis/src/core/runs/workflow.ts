import type { AttachmentWriter } from "../bots/ports.js";
import type { z } from "zod";
import type { CronTrigger } from "./cron.js";
import type { Envelope, PendingEvent } from "../events/event.js";
import type { GetState } from "../events/projection.js";
import type {
  CommandOutcome,
  EntryDef,
  PendingCommand,
  PendingQuery,
  QueryDef,
} from "../events/command.js";
import type { RunOutcome } from "./run-service.js";

export type { GetState } from "../events/projection.js";

export type WorkflowTrigger = EntryDef | CronTrigger;
export type WorkflowTriggers = WorkflowTrigger | readonly WorkflowTrigger[];
export interface WorkflowConcurrency<Trigger extends Envelope = Envelope> {
  limit?: number;
  onOverlap?: "queue" | "restart" | "ignore";
  /** Counts `limit` and applies `onOverlap` separately for each key. */
  key?: (trigger: Trigger) => string | number;
}

type TriggerPayload<T extends WorkflowTriggers> = T extends readonly WorkflowTrigger[]
  ? z.infer<T[number]["schema"]>
  : T extends WorkflowTrigger
    ? z.infer<T["schema"]>
    : never;

export function workflowTriggers(def: { trigger: WorkflowTriggers }): readonly WorkflowTrigger[] {
  return Array.isArray(def.trigger) ? def.trigger : [def.trigger as WorkflowTrigger];
}

export function validateWorkflow(
  def: Pick<WorkflowDef, "trigger"> & {
    concurrency?: WorkflowConcurrency<never>;
    result?: z.ZodType;
  },
  name?: string,
): void {
  const label = name === undefined ? "Workflow" : `Workflow "${name}"`;
  if ("maxConcurrent" in def)
    throw new TypeError(`${label} does not accept maxConcurrent; set concurrency.limit.`);
  const triggers = workflowTriggers(def);
  if (triggers.length === 0) throw new TypeError(`${label} needs at least one trigger.`);
  const missing = triggers.findIndex((trigger) => typeof trigger?.kind !== "string");
  if (missing !== -1)
    throw new TypeError(`${label} trigger ${missing} is not an event, command, or cron trigger.`);
  const query = triggers.find((trigger) => (trigger.kind as string) === "query");
  if (query !== undefined)
    throw new TypeError(
      `${label} triggers on query "${query.name}". A query is never appended, so nothing can react to it.`,
    );
  const keys = triggers.map((trigger) =>
    trigger.kind === "cron" ? `cron:${trigger.expression}` : `${trigger.kind}:${trigger.name}`,
  );
  if (new Set(keys).size !== keys.length) throw new TypeError(`${label} has duplicate triggers.`);
  const { limit = 1, onOverlap = "queue" } = def.concurrency ?? {};
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1))
    throw new TypeError(`${label} concurrency.limit must be a positive integer or Infinity.`);
  if (!["queue", "restart", "ignore"].includes(onOverlap))
    throw new TypeError(`${label} concurrency.onOverlap must be queue, restart, or ignore.`);
  if (onOverlap === "restart" && limit !== 1)
    throw new TypeError(`${label} restart requires concurrency.limit: 1.`);
  const key = def.concurrency?.key;
  if (key !== undefined && typeof key !== "function")
    throw new TypeError(`${label} concurrency.key must be a function.`);
  if (
    def.result !== undefined &&
    !(typeof def.result?.safeParse === "function" && "shape" in def.result)
  )
    throw new TypeError(`${label} result must be a zod object schema.`);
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

/** What the step is about, recorded on its `stelis.RunStarted` beside the command and cwd. */
export type StepTags =
  | Record<string, unknown>
  | ((step: { runId: string }) => Record<string, unknown> | Promise<Record<string, unknown>>);

/** What a plain step's process did: its exit code and the end of its terminal output as text. */
export interface StepExit {
  runId: string;
  exitCode: number;
  output: string;
}

export type StepReport<Shape extends z.ZodRawShape> =
  | ({ status: "succeeded" } & z.infer<z.ZodObject<Shape>>)
  | ({ status: "failed" } & Record<string, unknown>);

export type StepResult<Shape extends z.ZodRawShape | undefined> = Shape extends z.ZodRawShape
  ? StepReport<Shape>
  : StepExit;

/** Whether an entry appended while the step runs ends it. */
export type StepEnd = (entry: Envelope, step: { runId: string }) => boolean;

/**
 * How a step that ends on an entry ended: on the entry it waited for, or
 * failed, with the exit code when its process exited first and with the
 * reason when a handler failed the run. A run a handler succeeded itself
 * ended on no entry.
 */
export type StepEnding<Entry extends Envelope = Envelope> =
  | { status: "succeeded"; entry?: Entry }
  | { status: "failed"; exitCode?: number; reason?: string };

export function endsRun(def: EntryDef): StepEnd {
  return (entry, { runId }) =>
    def.is(entry) && (entry.runId === runId || payloadRunId(entry.payload) === runId);
}

function payloadRunId(payload: unknown): unknown {
  return typeof payload === "object" && payload !== null && "runId" in payload
    ? payload.runId
    : undefined;
}

export interface ExecuteSpec<Shape extends z.ZodRawShape | undefined = undefined> {
  command: StepCommand;
  tags?: StepTags;
  cwd?: string;
  result?: Shape;
  reopen?: StepCommand;
  endOn?: StepEnd | EntryDef;
}

/**
 * Resolves with what the command did, whatever its exit code, or with how a
 * step that ends on an entry ended; rejects with {@link WorkflowStepFailure}
 * only when stelis cancelled the step.
 */
export interface Execute {
  <Def extends EntryDef>(
    spec: ExecuteSpec<undefined> & { endOn: Def; result?: undefined },
  ): Promise<StepEnding<Envelope<z.infer<Def["schema"]>>>>;
  (spec: ExecuteSpec<undefined> & { endOn: StepEnd; result?: undefined }): Promise<StepEnding>;
  <Shape extends z.ZodRawShape | undefined = undefined>(
    spec: ExecuteSpec<Shape> & { endOn?: undefined },
  ): Promise<StepResult<Shape>>;
}

/** Thrown by `execute` when stelis cancelled the step before its command finished. */
export class WorkflowStepFailure extends Error {
  readonly runId: string;
  readonly data: { reason: string };

  constructor(runId: string, data: { reason: string }) {
    super(`Workflow step ${runId} did not finish: ${data.reason}`);
    this.name = "WorkflowStepFailure";
    this.runId = runId;
    this.data = data;
  }
}

export type WorkflowEmit = (pending: PendingEvent) => Promise<Envelope>;

export interface WorkflowSend {
  <Payload>(
    command: PendingCommand<Payload>,
    options?: { await?: false },
  ): Promise<Envelope<Payload>>;
  (command: PendingCommand, options: { await: true }): Promise<CommandOutcome>;
}

export type HandlerResult = Record<string, unknown>;

export interface WorkflowContext extends HandlerContext {
  execute: Execute;
  workflowId: string;
}

export interface WorkflowSpec<Trigger extends WorkflowTriggers, Result = void> {
  trigger: Trigger;
  /** Declined triggers spawn nothing and append nothing. */
  where?: (event: Envelope<TriggerPayload<Trigger>>) => boolean;
  concurrency?: WorkflowConcurrency<Envelope<TriggerPayload<Trigger>>>;
  /** What the handler returns, recorded on its `stelis.WorkflowSucceeded`; a return that does not parse fails the workflow, and returning nothing records none. */
  result?: z.ZodType<unknown, Result>;
  handler: (
    event: Envelope<TriggerPayload<Trigger>>,
    ctx: WorkflowContext,
  ) => Promise<Result | void>;
}

export interface WorkflowDef {
  readonly trigger: WorkflowTriggers;
  readonly where?: (event: Envelope) => boolean;
  readonly concurrency?: WorkflowConcurrency;
  readonly result?: z.ZodObject;
  readonly handler: (event: Envelope, ctx: WorkflowContext) => Promise<unknown>;
}

/**
 * Instances are memory-only: a restart abandons whatever was awaiting, and a
 * human re-triggers.
 */
export function defineWorkflow<Trigger extends WorkflowTriggers, Result = void>(
  spec: WorkflowSpec<Trigger, Result>,
): WorkflowDef {
  validateWorkflow(spec);
  return {
    trigger: spec.trigger,
    ...(spec.where ? { where: spec.where as WorkflowDef["where"] } : {}),
    ...(spec.result ? { result: spec.result as z.ZodObject } : {}),
    concurrency: {
      limit: spec.concurrency?.limit ?? 1,
      onOverlap: spec.concurrency?.onOverlap ?? "queue",
      ...(spec.concurrency?.key
        ? { key: spec.concurrency.key as NonNullable<WorkflowConcurrency["key"]> }
        : {}),
    },
    handler: spec.handler as WorkflowDef["handler"],
  };
}

export interface RegisteredWorkflow extends WorkflowDef {
  readonly name: string;
}

export type WorkflowRecord = Readonly<Record<string, WorkflowDef>>;

export function registerWorkflows(workflows: WorkflowRecord): RegisteredWorkflow[] {
  return Object.entries(workflows).map(([name, def]) => ({ ...def, name }));
}

export const HANDLER_ORIGIN_PREFIX = "handler:";

export function handlerOrigin(trigger: string): string {
  return `${HANDLER_ORIGIN_PREFIX}${trigger}`;
}

/** Reports a run's outcome from inside the app, as `stelis success` and `stelis fail` do. */
export interface RunCompletion {
  succeed(runId: string, data?: Record<string, unknown>): Promise<void>;
  fail(runId: string, data?: Record<string, unknown>): Promise<void>;
}

export interface HandlerContext {
  attachments?: AttachmentWriter;
  getState: GetState;
  emit: WorkflowEmit;
  /** Appends a line to this invocation's entry under Logs in the chat's History. */
  log(...values: unknown[]): void;
  runs: RunCompletion;
  send: WorkflowSend;
  signal: AbortSignal;
}

export interface HandlerSpec<Trigger extends EntryDef> {
  trigger: Trigger;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: HandlerContext,
  ) => Promise<void | HandlerResult>;
}

export interface HandlerDef {
  readonly trigger: EntryDef;
  readonly handler: (command: Envelope, ctx: HandlerContext) => Promise<void | HandlerResult>;
}

export type QueryContext = Pick<HandlerContext, "getState" | "signal">;

export interface QueryHandlerSpec<Trigger extends QueryDef> {
  trigger: Trigger;
  handler: (
    query: PendingQuery<z.infer<Trigger["schema"]>, unknown, Trigger["name"]>,
    ctx: QueryContext,
  ) => Promise<QueryReturn<Trigger>>;
}

type QueryReturn<Def extends QueryDef> = Def extends { result?: infer Result }
  ? Result extends z.ZodObject
    ? z.input<Result>
    : HandlerResult
  : HandlerResult;

export interface QueryHandlerDef {
  readonly trigger: QueryDef;
  readonly handler: (query: PendingQuery, ctx: QueryContext) => Promise<unknown>;
}

export function isQueryHandler(def: HandlerDef | QueryHandlerDef): def is QueryHandlerDef {
  return def.trigger.kind === "query";
}

/**
 * A handler with no instance: one decision and its appends, listed nowhere.
 * On a command trigger, a throw before the first append answers it with
 * `stelis.CommandRejected`, as a workflow's does, a later throw with
 * `stelis.CommandFailed`, and a return with `stelis.CommandHandled`; a command
 * still takes exactly one handler. On an event trigger several handlers may react to the same
 * event, and a throw records nothing, since there is no sender to answer.
 * On a query trigger it answers the caller and cannot append.
 */
export function defineHandler<Trigger extends QueryDef>(
  spec: QueryHandlerSpec<Trigger>,
): QueryHandlerDef;
export function defineHandler<Trigger extends EntryDef>(spec: HandlerSpec<Trigger>): HandlerDef;
export function defineHandler(
  spec: HandlerSpec<EntryDef> | QueryHandlerSpec<QueryDef>,
): HandlerDef | QueryHandlerDef {
  return { trigger: spec.trigger, handler: spec.handler } as HandlerDef | QueryHandlerDef;
}

export interface StepRun {
  workflowId: string;
  workflow: string;
  command: StepCommand;
  tags?: StepTags;
  cwd?: string;
  result?: z.ZodObject;
  reopen?: StepCommand;
  endOn?: StepEnd;
  lineage: Lineage;
}

export interface StepRunOptions {
  signal?: AbortSignal;
  onStarted?(runId: string): void;
}

export interface StepExecution {
  runId: string;
  outcome: RunOutcome;
  /** A plain step's terminal output, or why it could not start. */
  output?: string;
}

/** Rejects with {@link WorkflowStepFailure} when stelis cancelled the step. */
export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<StepExecution>;
}
