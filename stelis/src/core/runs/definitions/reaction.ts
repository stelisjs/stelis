import type { AttachmentWriter } from "../../bots/ports/attachments.js";
import type { ChatService } from "../../bots/services/chat-service.js";
import type { z } from "zod";
import type { CronTrigger } from "./cron.js";
import type {
  Envelope,
  EventDef,
  PendingEvent,
} from "../../eventsourcing/definitions/event.js";
import type { AppendOptions } from "../../eventsourcing/services/event-log.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
import type { ReadModel } from "../../eventsourcing/definitions/read-model.js";
import type {
  CommandDef,
  CommandOutcome,
  PendingCommand,
  PendingQuery,
  QueryDef,
} from "../../eventsourcing/definitions/command.js";
import type { RunOutcome } from "../services/run-service.js";
import type { RunState } from "../projections/run-fold.js";
import type { SessionReopens } from "../services/terminals.js";
import type { SessionLauncher } from "../../sessions/services/session-launcher.js";
import type { StepExit } from "../../system/commands/stelis-commands.js";

export type { GetState } from "../../eventsourcing/definitions/projection.js";

export interface Concurrency<Trigger extends Envelope = Envelope> {
  limit?: number;
  onOverlap?: "queue" | "restart" | "ignore";
  /** Counts `limit` and applies `onOverlap` separately for each key. */
  key?: (trigger: Trigger) => string | number;
}

export type ResolvedConcurrency = Required<Omit<Concurrency, "key">> &
  Pick<Concurrency, "key">;

function validateConcurrency(
  concurrency: Concurrency<never> | undefined,
  label: string,
): void {
  const { limit = 1, onOverlap = "queue", key } = concurrency ?? {};
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) {
    throw new TypeError(
      `${label} concurrency.limit must be a positive integer or Infinity.`,
    );
  }
  if (!["queue", "restart", "ignore"].includes(onOverlap)) {
    throw new TypeError(
      `${label} concurrency.onOverlap must be queue, restart, or ignore.`,
    );
  }
  if (onOverlap === "restart" && limit !== 1) {
    throw new TypeError(`${label} restart requires concurrency.limit: 1.`);
  }
  if (key !== undefined && typeof key !== "function") {
    throw new TypeError(`${label} concurrency.key must be a function.`);
  }
}

function resolveConcurrency(
  concurrency: Concurrency<never> | undefined,
): ResolvedConcurrency {
  return {
    limit: concurrency?.limit ?? 1,
    onOverlap: concurrency?.onOverlap ?? "queue",
    ...(concurrency?.key
      ? { key: concurrency.key as NonNullable<Concurrency["key"]> }
      : {}),
  };
}

export type ProcessManagerTrigger = EventDef | CronTrigger;
export type ProcessManagerTriggers =
  | ProcessManagerTrigger
  | readonly ProcessManagerTrigger[];

type TriggerPayload<T extends ProcessManagerTriggers> =
  T extends readonly ProcessManagerTrigger[]
    ? z.infer<T[number]["schema"]>
    : T extends ProcessManagerTrigger
      ? z.infer<T["schema"]>
      : never;

export function processManagerTriggers(def: {
  trigger: ProcessManagerTriggers;
}): readonly ProcessManagerTrigger[] {
  return Array.isArray(def.trigger)
    ? def.trigger
    : [def.trigger as ProcessManagerTrigger];
}

export function validateProcessManager(
  def: Pick<ProcessManagerDef, "trigger" | "debounce"> & {
    concurrency?: Concurrency<never>;
  },
  name?: string,
): void {
  const label =
    name === undefined ? "Process manager" : `Process manager "${name}"`;
  const triggers = processManagerTriggers(def);
  if (triggers.length === 0) {
    throw new TypeError(`${label} needs at least one trigger.`);
  }
  const missing = triggers.findIndex(
    (trigger) => typeof trigger?.kind !== "string",
  );
  if (missing !== -1) {
    throw new TypeError(
      `${label} trigger ${missing} is not an event or cron trigger.`,
    );
  }
  const entry = triggers.find(
    (trigger) => trigger.kind !== "event" && trigger.kind !== "cron",
  ) as { kind: string; name: string } | undefined;
  if (entry !== undefined) {
    throw new TypeError(
      `${label} triggers on ${entry.kind} "${entry.name}". A process manager reacts to events and crons; ` +
        `handle a ${entry.kind} with defineHandler.`,
    );
  }
  const keys = triggers.map((trigger) =>
    trigger.kind === "cron"
      ? `cron:${trigger.expression}`
      : `event:${trigger.name}`,
  );
  if (new Set(keys).size !== keys.length) {
    throw new TypeError(`${label} has duplicate triggers.`);
  }
  validateConcurrency(def.concurrency, label);
  const { debounce } = def;
  if (debounce !== undefined && !(Number.isFinite(debounce) && debounce >= 0)) {
    throw new TypeError(
      `${label} debounce must be a number of milliseconds, 0 or more.`,
    );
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

export function processManagerNameFromOrigin(
  origin: string,
): string | undefined {
  return origin.startsWith(PROCESS_MANAGER_ORIGIN_PREFIX)
    ? origin.slice(PROCESS_MANAGER_ORIGIN_PREFIX.length)
    : undefined;
}

export const HANDLER_ORIGIN_PREFIX = "handler:";

export function handlerOrigin(trigger: string): string {
  return `${HANDLER_ORIGIN_PREFIX}${trigger}`;
}

export type StepCommand =
  | string
  | ((step: { runId: string }) => string | Promise<string>);

export type StepTags =
  | Record<string, unknown>
  | ((step: {
      runId: string;
    }) => Record<string, unknown> | Promise<Record<string, unknown>>);

export type StepEnd = (entry: Envelope, step: { runId: string }) => boolean;

export type StepEnding =
  | { status: "succeeded"; entry?: Envelope }
  | { status: "failed"; exitCode?: number; reason?: string };

export interface ExecuteSpec {
  command: StepCommand;
  tags?: StepTags;
  cwd?: string;
  reopen?: StepCommand;
  endOn?: StepEnd;
  keepAlive?: boolean;
}

export interface Execute {
  (spec: ExecuteSpec & { endOn: StepEnd }): Promise<StepEnding>;
  (spec: ExecuteSpec & { endOn?: undefined }): Promise<StepExit>;
}

/**
 * Appends an event the command caused. `options` appends it to a stream at an
 * expected version, or correlates it with something other than the command.
 */
export type Emit = (
  pending: PendingEvent,
  options?: Pick<
    AppendOptions,
    "streamId" | "expectedVersion" | "correlationId"
  >,
) => Promise<Envelope>;

/**
 * Appends a command and resolves once its handler has returned or thrown,
 * however long that takes. With `await: false` it resolves with the envelope.
 */
export interface SendCommand {
  <Payload>(
    command: PendingCommand<Payload>,
    options: { await: false },
  ): Promise<Envelope<Payload>>;
  <Result>(
    command: PendingCommand<unknown, string, Result>,
    options?: { await?: true },
  ): Promise<CommandOutcome<Result>>;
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
  handler: (
    event: Envelope<TriggerPayload<Trigger>>,
    ctx: ProcessManagerContext,
  ) => Promise<void>;
}

export interface ProcessManagerDef {
  readonly trigger: ProcessManagerTriggers;
  readonly where?: (event: Envelope) => boolean;
  readonly concurrency: ResolvedConcurrency;
  readonly debounce?: number;
  readonly handler: (
    event: Envelope,
    ctx: ProcessManagerContext,
  ) => Promise<unknown>;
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
  return Object.entries(processManagers).map(([name, def]) => ({
    ...def,
    name,
  }));
}

export interface HandlerContext {
  attachments?: AttachmentWriter;
  /** The id of the Bot whose session sent this command through a tool. */
  bot?: string;
  getState: GetState;
  emit: Emit;
  /** Appends a line to this command's entry under Logs in the chat's History. */
  log(...values: unknown[]): void;
  runs: RunCompletion;
  sendCommand: SendCommand;
  signal: AbortSignal;
  /** Ends a step's process and resolves once it exited; a step with no process left is a no-op. */
  kill(runId: string): Promise<void>;
  readonly [STELIS_HOST]?: StelisHost;
}

export interface StelisHost {
  sessions?: Pick<SessionLauncher, "run" | "readTitle">;
  reopens?: SessionReopens;
  chats?: ChatService;
}

export const STELIS_HOST: unique symbol = Symbol("stelis.host");

export function stelisHost(ctx: HandlerContext): StelisHost {
  const host = ctx[STELIS_HOST];
  if (host === undefined) {
    throw new Error(
      "This process lends no sessions or steps to stelis handlers.",
    );
  }
  return host;
}

export interface MachineContext {
  runs: {
    find(runId: string): RunState | undefined;
    list(): RunState[];
  };
}

/** The name of the one machine that must claim the command; `undefined` lets any machine that runs its group claim it. */
export type PickMachine<Payload = unknown> = (
  command: Envelope<Payload>,
  ctx: MachineContext,
) => string | undefined;

export interface HandlerSpec<Trigger extends CommandDef> {
  trigger: Trigger;
  concurrency?: Concurrency<Envelope<z.infer<Trigger["schema"]>>>;
  machine?: PickMachine<z.infer<Trigger["schema"]>>;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: HandlerContext,
  ) => Promise<void | HandlerResult>;
}

export interface HandlerDef {
  readonly trigger: CommandDef;
  readonly concurrency: ResolvedConcurrency;
  readonly machine?: PickMachine;
  readonly handler: (
    command: Envelope,
    ctx: HandlerContext,
  ) => Promise<void | HandlerResult>;
  readonly [STARTS_RUNS]?: true;
}

export const STARTS_RUNS: unique symbol = Symbol("stelis.startsRuns");

export interface RunHandlerContext extends HandlerContext {
  execute: Execute;
}

export interface RunHandlerSpec<Trigger extends CommandDef> {
  trigger: Trigger;
  concurrency?: Concurrency<Envelope<z.infer<Trigger["schema"]>>>;
  machine?: PickMachine<z.infer<Trigger["schema"]>>;
  handler: (
    command: Envelope<z.infer<Trigger["schema"]>>,
    ctx: RunHandlerContext,
  ) => Promise<void | HandlerResult>;
}

export function defineRunHandler<Trigger extends CommandDef>(
  spec: RunHandlerSpec<Trigger>,
): HandlerDef {
  return {
    ...defineHandler(spec as unknown as HandlerSpec<Trigger>),
    [STARTS_RUNS]: true,
  };
}

export interface QueryContext extends Pick<
  HandlerContext,
  "getState" | "signal"
> {
  /** The read model's database, read-only, with the events applied so far; throws when this process does not run it. */
  readModel<Db>(def: ReadModel<Db>): Promise<Db>;
}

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
  readonly handler: (
    query: PendingQuery,
    ctx: QueryContext,
  ) => Promise<unknown>;
}

export function isQueryHandler(
  def: HandlerDef | QueryHandlerDef,
): def is QueryHandlerDef {
  return def.trigger.kind === "query";
}

export function validateHandler(def: {
  trigger?: { kind?: unknown; name?: unknown };
  concurrency?: Concurrency<never>;
  machine?: unknown;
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
    throw new TypeError(
      `${label} answers a query, which takes no concurrency.`,
    );
  }
  if (def.machine !== undefined) {
    if (kind === "query") {
      throw new TypeError(
        `${label} answers a query, which runs where it is asked.`,
      );
    }
    if (typeof def.machine !== "function") {
      throw new TypeError(`${label} machine must be a function.`);
    }
  }
  validateConcurrency(def.concurrency, label);
}

/**
 * Answers one command or query. A command's handler may append events and
 * send commands, `stelis.ExecuteCliCommand` and `stelis.RunAgentSession` among them; a throw before its first append rejects
 * the command with `stelis.CommandRejected`, a later throw fails it with
 * `stelis.CommandFailed`, and a return records `stelis.CommandHandled`.
 * Commands of one type run one at a time unless `concurrency` says otherwise.
 * A query's handler answers the caller and cannot append.
 */
export function defineHandler<Trigger extends QueryDef>(
  spec: QueryHandlerSpec<Trigger>,
): QueryHandlerDef;
export function defineHandler<Trigger extends CommandDef>(
  spec: HandlerSpec<Trigger>,
): HandlerDef;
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
    ...(command.machine === undefined
      ? {}
      : { machine: command.machine as NonNullable<HandlerDef["machine"]> }),
    handler: command.handler,
  };
}

export interface StepRun {
  commandId: string;
  handler: string;
  command: StepCommand;
  tags?: StepTags;
  cwd?: string;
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

  output?: string;
}

export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<StepExecution>;
  kill(runId: string): Promise<void>;
}
