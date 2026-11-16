import type { AttachmentWriter } from "../bots/ports.js";
import type { z } from "zod";
import type { CronTrigger } from "./cron.js";
import type { Envelope, EventDef, PendingEvent } from "../events/event.js";
import type { GetState } from "../events/projection.js";
import type {
  CommandDef,
  CommandOutcome,
  EntryDef,
  PendingCommand,
  PendingQuery,
  QueryDef,
} from "../events/command.js";
import type { RunOutcome } from "./run-service.js";
import type { RunSession } from "../sessions/session-type.js";

export type { GetState } from "../events/projection.js";

export interface Concurrency<Trigger extends Envelope = Envelope> {
  limit?: number;
  onOverlap?: "queue" | "restart" | "ignore";
  /** Counts `limit` and applies `onOverlap` separately for each key. */
  key?: (trigger: Trigger) => string | number;
}

export type ResolvedConcurrency = Required<Omit<Concurrency, "key">> & Pick<Concurrency, "key">;

function validateConcurrency(concurrency: Concurrency<never> | undefined, label: string): void {
  const { limit = 1, onOverlap = "queue", key } = concurrency ?? {};
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) {
    throw new TypeError(`${label} concurrency.limit must be a positive integer or Infinity.`);
  }
  if (!["queue", "restart", "ignore"].includes(onOverlap)) {
    throw new TypeError(`${label} concurrency.onOverlap must be queue, restart, or ignore.`);
  }
  if (onOverlap === "restart" && limit !== 1) {
    throw new TypeError(`${label} restart requires concurrency.limit: 1.`);
  }
  if (key !== undefined && typeof key !== "function") {
    throw new TypeError(`${label} concurrency.key must be a function.`);
  }
}

function resolveConcurrency(concurrency: Concurrency<never> | undefined): ResolvedConcurrency {
  return {
    limit: concurrency?.limit ?? 1,
    onOverlap: concurrency?.onOverlap ?? "queue",
    ...(concurrency?.key ? { key: concurrency.key as NonNullable<Concurrency["key"]> } : {}),
  };
}

export type ProcessManagerTrigger = EventDef | CronTrigger;
export type ProcessManagerTriggers = ProcessManagerTrigger | readonly ProcessManagerTrigger[];

type TriggerPayload<T extends ProcessManagerTriggers> = T extends readonly ProcessManagerTrigger[]
  ? z.infer<T[number]["schema"]>
  : T extends ProcessManagerTrigger
    ? z.infer<T["schema"]>
    : never;

export function processManagerTriggers(def: {
  trigger: ProcessManagerTriggers;
}): readonly ProcessManagerTrigger[] {
  return Array.isArray(def.trigger) ? def.trigger : [def.trigger as ProcessManagerTrigger];
}

export function validateProcessManager(
  def: Pick<ProcessManagerDef, "trigger" | "debounce"> & { concurrency?: Concurrency<never> },
  name?: string,
): void {
  const label = name === undefined ? "Process manager" : `Process manager "${name}"`;
  const triggers = processManagerTriggers(def);
  if (triggers.length === 0) {
    throw new TypeError(`${label} needs at least one trigger.`);
  }
  const missing = triggers.findIndex((trigger) => typeof trigger?.kind !== "string");
  if (missing !== -1) {
    throw new TypeError(`${label} trigger ${missing} is not an event or cron trigger.`);
  }
  const entry = triggers.find((trigger) => trigger.kind !== "event" && trigger.kind !== "cron") as
    | { kind: string; name: string }
    | undefined;
  if (entry !== undefined) {
    throw new TypeError(
      `${label} triggers on ${entry.kind} "${entry.name}". A process manager reacts to events and crons; ` +
        `handle a ${entry.kind} with defineHandler.`,
    );
  }
  const keys = triggers.map((trigger) =>
    trigger.kind === "cron" ? `cron:${trigger.expression}` : `event:${trigger.name}`,
  );
  if (new Set(keys).size !== keys.length) {
    throw new TypeError(`${label} has duplicate triggers.`);
  }
  validateConcurrency(def.concurrency, label);
  const { debounce } = def;
  if (debounce !== undefined && !(Number.isFinite(debounce) && debounce >= 0)) {
    throw new TypeError(`${label} debounce must be a number of milliseconds, 0 or more.`);
  }
}

export interface Lineage {
  origin: string;
  processManagerId?: string;
  causationId?: string;
  correlationId?: string;
}

export const PROCESS_MANAGER_ORIGIN_PREFIX = "process-manager:";

export function processManagerOrigin(name: string): string {
  return `${PROCESS_MANAGER_ORIGIN_PREFIX}${name}`;
}

export function processManagerNameFromOrigin(origin: string): string | undefined {
  return origin.startsWith(PROCESS_MANAGER_ORIGIN_PREFIX)
    ? origin.slice(PROCESS_MANAGER_ORIGIN_PREFIX.length)
    : undefined;
}

export const HANDLER_ORIGIN_PREFIX = "handler:";

export function handlerOrigin(trigger: string): string {
  return `${HANDLER_ORIGIN_PREFIX}${trigger}`;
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
  /** The process outlives a step that succeeds before it exits, until `kill` ends it. */
  keepAlive?: boolean;
}

/**
 * Resolves with what the command did, whatever its exit code, or with how a
 * step that ends on an entry ended; rejects with {@link StepCancelled} only
 * when stelis cancelled the step.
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
export class StepCancelled extends Error {
  readonly runId: string;
  readonly data: { reason: string };

  constructor(runId: string, data: { reason: string }) {
    super(`Step ${runId} did not finish: ${data.reason}`);
    this.name = "StepCancelled";
    this.runId = runId;
    this.data = data;
  }
}

export type Emit = (pending: PendingEvent) => Promise<Envelope>;

/**
 * Appends a command and resolves once its handler has returned or thrown,
 * however long that takes. With `await: false` it resolves with the envelope.
 */
export interface SendCommand {
  <Payload>(
    command: PendingCommand<Payload>,
    options: { await: false },
  ): Promise<Envelope<Payload>>;
  (command: PendingCommand, options?: { await?: true }): Promise<CommandOutcome>;
}

export type HandlerResult = Record<string, unknown>;

/** Reports a run's outcome from inside the app, as `stelis success` and `stelis fail` do. */
export interface RunCompletion {
  succeed(runId: string, data?: Record<string, unknown>): Promise<void>;
  fail(runId: string, data?: Record<string, unknown>): Promise<void>;
}

export interface ProcessManagerContext {
  attachments?: AttachmentWriter;
  getState: GetState;
  /** Appends a line to this instance's entry under Logs in the chat's History. */
  log(...values: unknown[]): void;
  sendCommand: SendCommand;
  signal: AbortSignal;
  processManagerId: string;
}

export interface ProcessManagerSpec<Trigger extends ProcessManagerTriggers> {
  trigger: Trigger;
  /** Declined triggers spawn nothing and append nothing. */
  where?: (event: Envelope<TriggerPayload<Trigger>>) => boolean;
  concurrency?: Concurrency<Envelope<TriggerPayload<Trigger>>>;
  /**
   * Milliseconds a trigger waits before it starts an instance. A later
   * trigger with the same `concurrency.key` replaces the waiting one and
   * waits the full time again, so a burst starts one instance, for its last
   * trigger.
   */
  debounce?: number;
  handler: (event: Envelope<TriggerPayload<Trigger>>, ctx: ProcessManagerContext) => Promise<void>;
}

export interface ProcessManagerDef {
  readonly trigger: ProcessManagerTriggers;
  readonly where?: (event: Envelope) => boolean;
  readonly concurrency: ResolvedConcurrency;
  readonly debounce?: number;
  readonly handler: (event: Envelope, ctx: ProcessManagerContext) => Promise<unknown>;
}

/**
 * Reacts to events and cron ticks by sending commands. Instances are
 * memory-only: a restart abandons whatever was awaiting.
 */
export function defineProcessManager<Trigger extends ProcessManagerTriggers>(
  spec: ProcessManagerSpec<Trigger>,
): ProcessManagerDef {
  validateProcessManager(spec);
  return {
    trigger: spec.trigger,
    ...(spec.where ? { where: spec.where as ProcessManagerDef["where"] } : {}),
    concurrency: resolveConcurrency(spec.concurrency),
    ...(spec.debounce ? { debounce: spec.debounce } : {}),
    handler: spec.handler as ProcessManagerDef["handler"],
  };
}

export interface RegisteredProcessManager extends ProcessManagerDef {
  readonly name: string;
}

export type ProcessManagerRecord = Readonly<Record<string, ProcessManagerDef>>;

export function registerProcessManagers(
  processManagers: ProcessManagerRecord,
): RegisteredProcessManager[] {
  return Object.entries(processManagers).map(([name, def]) => ({ ...def, name }));
}

export interface HandlerContext {
  attachments?: AttachmentWriter;
  getState: GetState;
  emit: Emit;
  execute: Execute;
  /** Appends a line to this command's entry under Logs in the chat's History. */
  log(...values: unknown[]): void;
  runs: RunCompletion;
  sendCommand: SendCommand;
  signal: AbortSignal;
  /** Ends a step's process and resolves once it exited; a step with no process left is a no-op. */
  kill(runId: string): Promise<void>;
  /**
   * Starts a Claude Code session of a type, or resumes one, as a kept-alive step,
   * and resolves when its turn ends, when its process exits, or when it is stopped.
   */
  runSession: RunSession;
}

export interface HandlerSpec<Trigger extends CommandDef> {
  trigger: Trigger;
  concurrency?: Concurrency<Envelope<z.infer<Trigger["schema"]>>>;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: HandlerContext,
  ) => Promise<void | HandlerResult>;
}

export interface HandlerDef {
  readonly trigger: CommandDef;
  readonly concurrency: ResolvedConcurrency;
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

export function validateHandler(def: {
  trigger?: { kind?: unknown; name?: unknown };
  concurrency?: Concurrency<never>;
}): void {
  const { kind, name } = def.trigger ?? {};
  if (kind === "event" || kind === "cron") {
    throw new TypeError(
      `A handler triggers on ${kind === "cron" ? "a cron" : `event "${String(name)}"`}. ` +
        `A handler answers one command or query; react to events and crons with defineProcessManager.`,
    );
  }
  if (kind !== "command" && kind !== "query") {
    throw new TypeError("A handler's trigger must be a command or a query.");
  }
  const label = `Handler for "${String(name)}"`;
  if (kind === "query" && def.concurrency !== undefined) {
    throw new TypeError(`${label} answers a query, which takes no concurrency.`);
  }
  validateConcurrency(def.concurrency, label);
}

/**
 * Answers one command or query. A command's handler may append events,
 * execute steps and send commands; a throw before its first append rejects
 * the command with `stelis.CommandRejected`, a later throw fails it with
 * `stelis.CommandFailed`, and a return records `stelis.CommandHandled`.
 * Commands of one type run one at a time unless `concurrency` says otherwise.
 * A query's handler answers the caller and cannot append.
 */
export function defineHandler<Trigger extends QueryDef>(
  spec: QueryHandlerSpec<Trigger>,
): QueryHandlerDef;
export function defineHandler<Trigger extends CommandDef>(spec: HandlerSpec<Trigger>): HandlerDef;
export function defineHandler(
  spec: HandlerSpec<CommandDef> | QueryHandlerSpec<QueryDef>,
): HandlerDef | QueryHandlerDef {
  validateHandler(spec);
  if (spec.trigger.kind === "query") {
    return { trigger: spec.trigger, handler: spec.handler } as QueryHandlerDef;
  }
  const command = spec as HandlerSpec<CommandDef>;
  return {
    trigger: command.trigger,
    concurrency: resolveConcurrency(command.concurrency),
    handler: command.handler,
  };
}

export interface StepRun {
  commandId: string;
  handler: string;
  command: StepCommand;
  tags?: StepTags;
  cwd?: string;
  result?: z.ZodObject;
  reopen?: StepCommand;
  endOn?: StepEnd;
  keepAlive?: boolean;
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

/** Rejects with {@link StepCancelled} when stelis cancelled the step. */
export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<StepExecution>;
  kill(runId: string): Promise<void>;
}
