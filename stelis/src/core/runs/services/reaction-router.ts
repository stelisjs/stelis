import { createLogGetState } from "../../eventsourcing/services/get-state.js";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type {
  Envelope,
  PendingEvent,
} from "../../eventsourcing/definitions/event.js";
import type {
  CommandOutcome,
  PendingCommand,
} from "../../eventsourcing/definitions/command.js";
import type {
  AppendOptions,
  EventLog,
} from "../../eventsourcing/services/event-log.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import { withSender } from "../../eventsourcing/services/send-scope.js";
import {
  CronTriggered,
  CommandClaimed,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  ProcessManagerCancelled,
  ProcessManagerFailed,
  ProcessManagerSucceeded,
} from "../../system/events/stelis-events.js";
import {
  commandEnd,
  isHandlerEnd,
  type CommandEnd,
} from "../../system/projections/command-end.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { commandStream, type CommandClaims } from "./command-claims.js";
import {
  StepCancelled,
  UnknownProcessManager,
  UnknownRun,
} from "../errors/run-errors.js";
import type { WarningHook } from "../projections/run-fold.js";
import {
  handlerOrigin,
  isQueryHandler,
  processManagerNameFromOrigin,
  processManagerOrigin,
  processManagerTriggers,
  registerProcessManagers,
  type Concurrency,
  type Emit,
  type Execute,
  type ExecuteSpec,
  type GetState,
  type HandlerContext,
  type HandlerDef,
  STARTS_RUNS,
  STELIS_HOST,
  type MachineContext,
  type RunHandlerContext,
  type StelisHost,
  type Lineage,
  type ProcessManagerContext,
  type ProcessManagerRecord,
  type QueryHandlerDef,
  type RegisteredProcessManager,
  type ResolvedConcurrency,
  type SendCommand,
  type StepCommand,
  type StepEnd,
  type StepExecution,
  type StepExecutor,
} from "../definitions/reaction.js";
import { reason } from "../../../shared/reason.js";
import type { StepExit } from "../../system/commands/stelis-commands.js";
import { CronScheduler } from "./cron-scheduler.js";
import { MemoryRouterState } from "./memory-router-state.js";
import { MemoryTimers } from "./memory-timers.js";
import type {
  RouterState,
  StoredDebounce,
  StoredInstance,
  StoredPending,
  StoredRouterState,
} from "../ports/router-state.js";
import type { Timers } from "../ports/timers.js";
import { note } from "./run-log-recorder.js";

export type ProcessManagerStatus =
  | "running"
  | "queued"
  | "done"
  | "failed"
  | "cancelled"
  | "abandoned";

export interface ProcessManagerInstance {
  processManagerId: string;
  name: string;
  status: ProcessManagerStatus;
  startedAtPosition: number;
  triggerEventId?: string;
  endedAtPosition?: number;
  error?: string;
}

export interface ProcessManagerOutcome {
  processManagerId: string;
  name: string;
  status: "succeeded" | "failed" | "cancelled" | "abandoned";
  reason?: string;
}

/**
 * A command whose handler has not ended yet, with the runs its steps started.
 * A command `waiting` for a machine to claim it has no `machine` yet.
 */
export interface CommandInstance {
  commandId: string;
  command: string;
  status: "waiting" | "queued" | "running";
  startedAtPosition: number;
  runIds: string[];
  machineId?: string;
  machine?: string;
}

export const UNKNOWN_PROCESS_MANAGER_NAME = "unknown";

const SETTLED_COMMANDS_KEPT = 100;

const STOPPED = "stelis stopped before the command finished.";

const DEFAULT_CLAIM_DEADLINE_MS = 20 * 60_000;

const CLAIM_KEY = "claim:";

const DEBOUNCE_KEY = "debounce:";

const END_TYPES = [
  CommandHandled.name,
  CommandRejected.name,
  CommandFailed.name,
];

const ROUTED_KINDS: Envelope["kind"][] = ["event", "command"];

const noop: WarningHook = () => {};

interface Live {
  controller: AbortController;
  appended: boolean;
  cancellationReason?: string;
}

interface Waiting {
  start(): void;
  supersede(why: string): void;
}

interface Debounced {
  def: RegisteredProcessManager;
  trigger: Envelope;
  at: Date;
}

interface Admitted {
  def: RegisteredProcessManager;
  trigger: Envelope;
}

interface Resumed {
  processManagerId: string;
  sent: readonly Envelope[];
}

type Settled = Pick<CommandOutcome, "status" | "reason" | "result">;

interface Job {
  trigger: Envelope;
  live: Live;
  call(trigger: Envelope): Promise<unknown>;
  returned(value: unknown): Promise<void>;
  threw(err: unknown): Promise<void>;
  cleanup(): void;
}

interface StepWatcher {
  endOn: StepEnd;
  matched?: Envelope;
  settling?: boolean;
}

export interface ReactionRouterOptions {
  log: EventLog;
  processManagers?: ProcessManagerRecord;
  handlers?: readonly (HandlerDef | QueryHandlerDef)[];
  attachments?: HandlerContext["attachments"];
  executor: StepExecutor;
  warn?: WarningHook;
  recordOutput?(runId: string, chunk: string): void;
  /** How handlers and process managers read state; by default a read of `log`. */
  getState?: GetState;
  runs?: {
    succeed(runId: string, data: Record<string, unknown>): Promise<unknown>;
    fail(runId: string, data: Record<string, unknown>): Promise<unknown>;
  } & Partial<MachineContext["runs"]>;
  host?: StelisHost;
  /** The handlers this process runs; every one in `handlers` by default. */
  local?: ReadonlySet<HandlerDef | QueryHandlerDef>;
  /** The process managers this process starts, and whose crons it schedules; every one by default. */
  localProcessManagers?: ReadonlySet<string>;
  /** Whether this process is the API process, which rejects commands no machine claims; true by default. */
  api?: boolean;
  /** Makes this process claim each command it runs; only a process without the API claims. */
  claims?: CommandClaims;
  /** How long a command may wait for a claim before it is rejected; 20 minutes by default. */
  claimDeadlineMs?: number;
  /** Claim deadlines and cron ticks; `setTimeout` by default. */
  timers?: Timers;
  /** Where the router keeps what a start works out from the log; memory by default. */
  state?: RouterState;
}

/**
 * Runs each command through its handler and each trigger event through the
 * process managers that react to it.
 *
 * Nothing here throws at its caller: a handler that rejects ends its command
 * and the process stays up.
 */
export class ReactionRouter {
  readonly #log: EventLog;
  readonly #getState: GetState;
  readonly #attachments: HandlerContext["attachments"];
  readonly #runs: HandlerContext["runs"];
  readonly #processManagers: readonly RegisteredProcessManager[];
  readonly #scheduler: CronScheduler;
  readonly #scheduled = new Map<string, RegisteredProcessManager>();
  readonly #here = new Map<string, RegisteredProcessManager>();
  readonly #executor: StepExecutor;
  readonly #warn: WarningHook;
  readonly #recordOutput: ReactionRouterOptions["recordOutput"];
  readonly #api: boolean;
  readonly #local: ReadonlySet<HandlerDef | QueryHandlerDef> | undefined;
  readonly #host: StelisHost | undefined;
  readonly #machineContext: MachineContext;
  readonly #split: boolean;
  readonly #claims: CommandClaims | undefined;
  readonly #claimDeadlineMs: number;
  readonly #remote = new Set<string>();
  readonly #claimedHere = new Set<string>();
  readonly #deadlines = new Map<string, Envelope>();
  readonly #timers: Timers;
  readonly #state: RouterState;
  readonly #claimable: string[];
  readonly #open = new Map<string, OpenCommand>();
  readonly #unended = new Map<string, StoredInstance>();
  #claiming: Promise<void> = Promise.resolve();
  readonly #byTrigger = new Map<string, RegisteredProcessManager[]>();
  readonly #handlers = new Map<string, HandlerDef>();
  readonly #instances = new Map<string, ProcessManagerInstance>();
  readonly #elsewhere = new Set<string>();
  readonly #commands = new Map<string, CommandInstance>();
  readonly #live = new Set<Live>();
  readonly #liveBySlot = new Map<string, Set<Live>>();
  readonly #queued = new Map<string, Waiting[]>();
  readonly #debounced = new Map<string, Debounced>();
  readonly #pending = new Map<string, Admitted>();
  #restored: Pick<StoredRouterState, "debounced" | "pending"> = {};
  #adopting = 0;
  readonly #reaching = new Set<{ position: number; reached(): void }>();
  readonly #running = new Set<Promise<void>>();
  readonly #watchers = new Map<string, StepWatcher>();
  readonly #settled = new Map<string, Settled>();
  readonly #waiters = new Map<
    string,
    Set<(settled: Settled | undefined) => void>
  >();
  readonly #outcomeWaiters = new Map<
    string,
    Set<(outcome: ProcessManagerOutcome | undefined) => void>
  >();
  #position = 0;
  #positionId: string | undefined;
  #current = false;
  #dirty = false;
  #saved: Promise<void> = Promise.resolve();
  #controller: AbortController | undefined;
  #following: Promise<void> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(options: ReactionRouterOptions) {
    this.#log = options.log;
    this.#getState = options.getState ?? createLogGetState(options.log);
    this.#attachments = options.attachments;
    this.#runs = completion(options.runs);
    this.#executor = options.executor;
    this.#warn = options.warn ?? noop;
    this.#recordOutput = options.recordOutput;
    this.#api = options.api ?? true;
    this.#local = options.local;
    this.#host = options.host;
    const runs = options.runs;
    this.#machineContext = {
      runs: {
        find: (runId) => runs?.find?.(runId),
        list: () => runs?.list?.() ?? [],
      },
    };
    this.#claims = options.claims;
    this.#claimDeadlineMs =
      options.claimDeadlineMs ?? DEFAULT_CLAIM_DEADLINE_MS;
    this.#timers = options.timers ?? new MemoryTimers();
    this.#timers.onFire((key) => this.#fired(key));
    this.#state = options.state ?? new MemoryRouterState();

    this.#processManagers = registerProcessManagers(
      options.processManagers ?? {},
    );
    const here = this.#processManagers.filter(
      (def) => options.localProcessManagers?.has(def.name) ?? true,
    );
    this.#scheduler = new CronScheduler(
      this.#log,
      here,
      this.#timers,
      this.#warn,
    );
    for (const def of here) {
      this.#here.set(def.name, def);
      for (const trigger of processManagerTriggers(def)) {
        if (trigger.kind === "cron") {
          this.#scheduled.set(def.name, def);
        } else {
          appendTo(this.#byTrigger, trigger.name, def);
        }
      }
    }
    for (const def of options.handlers ?? []) {
      if (isQueryHandler(def)) {
        continue;
      }
      if (this.#handlers.has(def.trigger.name)) {
        throw new Error(`Command "${def.trigger.name}" has two handlers.`);
      }
      this.#handlers.set(def.trigger.name, def);
    }
    this.#split =
      this.#claims !== undefined ||
      [...this.#handlers.values()].some((def) => !this.#runsLocally(def));
    this.#claimable = this.#split
      ? [...this.#handlers.values()]
          .filter((def) => this.#waitsForClaim(def))
          .map((def) => def.trigger.name)
          .sort()
      : [];
  }

  /**
   * Loads the stored state, reads the log after it, then follows the live
   * tail. Stored debounces wait out their time again, and a stored running or
   * queued instance starts over: its body is called again, and each command it
   * sent before answers with that command's outcome instead of being sent
   * again. Any other instance that has not ended is recorded `abandoned`.
   */
  async start(signal?: AbortSignal): Promise<void> {
    if (this.#stopping) {
      await this.#stopping;
    }
    if (this.#controller) {
      throw new Error("ReactionRouter is already started.");
    }
    const controller = new AbortController();
    this.#stopping = undefined;
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
      }
    }

    await this.#restore();
    for await (const event of this.#log.read({
      fromPosition: this.#position,
      kinds: ROUTED_KINDS,
    })) {
      this.#replay(event);
    }
    for (const entry of this.#open.values()) {
      this.#reopen(entry);
    }
    await this.#resume();
    this.#current = true;
    this.#persist();

    this.#following = this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`ReactionRouter live tail stopped: ${reason(err)}`);
    });
    this.#scheduler.start(controller.signal);
  }

  #runsLocally(def: HandlerDef): boolean {
    return this.#local?.has(def) ?? true;
  }

  #waitsForClaim(def: HandlerDef): boolean {
    return this.#api ? !this.#runsLocally(def) : this.#runsLocally(def);
  }

  async #restore(): Promise<void> {
    const stored = await this.#load();
    this.#open.clear();
    this.#unended.clear();
    this.#position = stored?.position ?? 0;
    this.#positionId = stored?.entryId;
    this.#restored = {
      debounced: stored?.debounced ?? [],
      pending: stored?.pending ?? [],
    };
    this.#scheduler.restore(stored?.cronTicks ?? {});
    for (const instance of stored?.instances ?? []) {
      this.#unended.set(instance.processManagerId, { ...instance });
      if (!this.#instances.has(instance.processManagerId)) {
        this.#instances.set(instance.processManagerId, {
          ...instance,
          status: "abandoned",
        });
      }
    }
    for (const { command, claimedBy, runIds } of stored?.commands ?? []) {
      const def = this.#handlers.get(command.type);
      if (def === undefined) {
        throw new Error(
          `ReactionRouter has a stored open command "${command.type}" (${command.id}) with no handler.`,
        );
      }
      this.#open.set(command.id, {
        def,
        command,
        runIds,
        ...(claimedBy ? { claimedBy } : {}),
      });
    }
  }

  async #load(): Promise<StoredRouterState | undefined> {
    const stored = await this.#state.load();
    if (
      stored === undefined ||
      stored.waitsForClaim.join("\u0000") !== this.#claimable.join("\u0000")
    ) {
      return undefined;
    }
    return (await this.#matchesLog(stored)) ? stored : undefined;
  }

  async #matchesLog(stored: StoredRouterState): Promise<boolean> {
    if (stored.position === 0) {
      return true;
    }
    for await (const entry of this.#log.read({
      fromPosition: stored.position - 1,
      kinds: ROUTED_KINDS,
    })) {
      return entry.position === stored.position && entry.id === stored.entryId;
    }
    return false;
  }

  #persist(): void {
    if (!this.#current || this.#dirty) {
      return;
    }
    this.#dirty = true;
    this.#saved = this.#saved.then(async () => {
      this.#dirty = false;
      try {
        await this.#state.save(this.#stored());
      } catch (err) {
        this.#warn(`ReactionRouter could not save its state: ${reason(err)}`);
      }
    });
  }

  #stored(): StoredRouterState {
    return {
      position: this.#position,
      ...(this.#positionId === undefined ? {} : { entryId: this.#positionId }),
      waitsForClaim: this.#claimable,
      commands: [...this.#open.values()].map(
        ({ command, claimedBy, runIds }) => ({
          command,
          runIds: [...runIds],
          ...(claimedBy === undefined ? {} : { claimedBy }),
        }),
      ),
      instances: [...this.#unended.values()].map((instance) => ({
        ...instance,
      })),
      cronTicks: this.#scheduler.ticks(),
      debounced: [...this.#debounced.values()].map(
        ({ def, trigger, at }): StoredDebounce => ({
          processManager: def.name,
          triggerPosition: trigger.position,
          at: at.toISOString(),
        }),
      ),
      pending: [...this.#pending].map(
        ([processManagerId, { def, trigger }]): StoredPending => ({
          processManagerId,
          processManager: def.name,
          triggerPosition: trigger.position,
        }),
      ),
    };
  }

  async #resume(): Promise<void> {
    const { pending = [], debounced = [] } = this.#restored;
    this.#restored = {};
    for (const entry of pending) {
      const known = this.#instances.get(entry.processManagerId);
      if (known !== undefined && known.status !== "abandoned") {
        continue;
      }
      const found = await this.#storedTrigger(entry);
      if (found === undefined) {
        continue;
      }
      const sent = await this.#sentBy(
        entry.processManagerId,
        found.trigger.position,
      );
      this.#admitTrigger(found.def, found.trigger, found.slot, {
        processManagerId: entry.processManagerId,
        sent,
      });
    }
    for (const entry of debounced) {
      const found = await this.#storedTrigger(entry);
      if (found !== undefined) {
        this.#debounce(
          found.def,
          found.trigger,
          found.slot,
          new Date(entry.at),
        );
      }
    }
  }

  async #storedTrigger(
    entry: StoredDebounce | StoredPending,
  ): Promise<(Admitted & { slot: string }) | undefined> {
    const def = this.#here.get(entry.processManager);
    if (def === undefined) {
      return undefined;
    }
    let trigger: Envelope | undefined;
    for await (const found of this.#log.read({
      fromPosition: entry.triggerPosition - 1,
      kinds: ROUTED_KINDS,
    })) {
      trigger = found.position === entry.triggerPosition ? found : undefined;
      break;
    }
    if (trigger === undefined) {
      return undefined;
    }
    try {
      return {
        def,
        trigger,
        slot: slotOf(
          `process-manager\u0000${def.name}`,
          def.concurrency,
          trigger,
        ),
      };
    } catch {
      return undefined;
    }
  }

  async #sentBy(
    processManagerId: string,
    fromPosition: number,
  ): Promise<Envelope[]> {
    const sent: Envelope[] = [];
    for await (const entry of this.#log.read({
      fromPosition,
      kinds: ["command"],
    })) {
      if (entry.processManagerId === processManagerId) {
        sent.push(entry);
      }
    }
    return sent;
  }

  #fired(key: string): void {
    try {
      if (key.startsWith(DEBOUNCE_KEY)) {
        this.#fireDebounced(key.slice(DEBOUNCE_KEY.length));
        return;
      }
      if (key.startsWith(CLAIM_KEY)) {
        const command = this.#deadlines.get(key.slice(CLAIM_KEY.length));
        if (command !== undefined) {
          this.#reject(command);
        }
        return;
      }
      this.#scheduler.fire(key);
    } catch (err) {
      this.#warn(
        `ReactionRouter failed to handle the timer "${key}": ${reason(err)}`,
      );
    }
  }

  #foldOpen(event: Envelope): void {
    const def =
      event.kind === "command" ? this.#handlers.get(event.type) : undefined;
    if (def !== undefined && this.#waitsForClaim(def)) {
      this.#open.set(event.id, { def, command: event, runIds: [] });
      return;
    }
    if (CommandClaimed.is(event)) {
      const entry = this.#open.get(event.payload.commandId);
      if (entry !== undefined) {
        entry.claimedBy = {
          machineId: event.payload.machineId,
          machine: event.payload.machine,
        };
      }
      return;
    }
    if (RunStarted.is(event)) {
      const commandId = event.payload.tags["commandId"];
      if (typeof commandId === "string") {
        this.#open.get(commandId)?.runIds.push(event.payload.runId);
      }
      return;
    }
    const ended = commandEnd(event);
    if (ended !== undefined) {
      this.#open.delete(ended.commandId);
    }
  }

  #reopen({ def, command, claimedBy, runIds }: OpenCommand): void {
    if (claimedBy === undefined) {
      this.#receive(def, command);
      return;
    }
    this.#remote.add(command.id);
    this.#commands.set(command.id, {
      commandId: command.id,
      command: command.type,
      status: "running",
      startedAtPosition: command.position,
      runIds,
      ...claimedBy,
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      fromPosition: this.#position,
      signal,
      kinds: ROUTED_KINDS,
    });
    for await (const event of events) {
      if (signal.aborted) {
        break;
      }
      this.#route(event);
    }
  }

  stop(): Promise<void> {
    if (this.#stopping) {
      return this.#stopping;
    }
    this.#controller?.abort();
    this.#controller = undefined;
    for (const { reached } of this.#reaching) {
      reached();
    }
    this.#reaching.clear();
    for (const slot of this.#debounced.keys()) {
      this.#timers.clear(debounceKey(slot));
    }
    this.#debounced.clear();
    for (const commandId of this.#deadlines.keys()) {
      this.#timers.clear(claimKey(commandId));
    }
    this.#deadlines.clear();
    const queued = [...this.#queued.values()].flat();
    this.#queued.clear();
    for (const waiting of queued) {
      waiting.supersede(STOPPED);
    }
    for (const { controller } of this.#live) {
      controller.abort();
    }
    for (const map of [this.#waiters, this.#outcomeWaiters]) {
      for (const waiters of map.values()) {
        for (const waiter of waiters) {
          waiter(undefined);
        }
      }
      map.clear();
    }
    this.#stopping = (async () => {
      await this.#scheduler.drain();
      await this.#following;
      await this.#claiming;
      while (this.#running.size > 0) {
        await Promise.allSettled([...this.#running]);
      }
      this.#persist();
      await this.#saved;
      this.#current = false;
    })();
    return this.#stopping;
  }

  /**
   * Takes the entries `write` adds, up to the position it returns, as history:
   * they are folded the way a start reads the log, and no handler or process
   * manager runs for them.
   */
  async adopt(write: () => Promise<number>): Promise<void> {
    this.#adopting++;
    try {
      const through = await write();
      if (this.#controller !== undefined && this.#position < through) {
        await new Promise<void>((reached) => {
          this.#reaching.add({ position: through, reached });
        });
      }
    } finally {
      this.#adopting--;
    }
    for (const entry of this.#open.values()) {
      if (!this.#commands.has(entry.command.id)) {
        this.#reopen(entry);
      }
    }
    this.#persist();
  }

  /**
   * How the instance ended, once it has; `undefined` when `signal` fires first.
   * Throws {@link UnknownProcessManager} for an id the router has never seen.
   */
  async awaitInstance(
    processManagerId: string,
    signal: AbortSignal,
  ): Promise<ProcessManagerOutcome | undefined> {
    const known = this.#instances.get(processManagerId);
    if (known === undefined) {
      throw new UnknownProcessManager(processManagerId);
    }
    const now = outcomeOf(known);
    if (now !== undefined) {
      return now;
    }
    return awaitKeyed(this.#outcomeWaiters, processManagerId, signal);
  }

  /** Starts every trigger still waiting out a debounce now; false when none was waiting. */
  flushDebounced(): boolean {
    const slots = [...this.#debounced.keys()];
    for (const slot of slots) {
      this.#fireDebounced(slot);
    }
    return slots.length > 0;
  }

  has(processManagerId: string): boolean {
    return this.#instances.has(processManagerId);
  }

  isRunning(commandId: string): boolean {
    return this.#commands.get(commandId)?.status === "running";
  }

  handles(command: string): boolean {
    return this.#handlers.has(command);
  }

  /**
   * Resolves once the command's handler has returned or thrown, here or in
   * another process, with what it appended; `pending` when `signal` fires
   * first, `waiting` while no machine has claimed it. The command must already
   * be in the log.
   */
  async awaitCommand(
    command: Envelope,
    signal: AbortSignal,
  ): Promise<CommandOutcome> {
    const settled =
      this.#settled.get(command.id) ??
      (await awaitKeyed(this.#waiters, command.id, signal));
    if (settled === undefined) {
      const waiting = this.#commands.get(command.id)?.status === "waiting";
      return {
        command,
        status: "pending",
        caused: [],
        ...(waiting ? { waiting } : {}),
      };
    }
    return {
      command,
      ...settled,
      caused:
        settled.status === "rejected" ? [] : await this.#causedBy(command),
    };
  }

  definitions() {
    return this.#processManagers.map((def) => ({
      name: def.name,
      triggers: processManagerTriggers(def).map((trigger) =>
        trigger.kind === "cron"
          ? {
              kind: "cron" as const,
              expression: trigger.expression,
              nextAt: this.#scheduler.nextAt(def.name, trigger.expression),
            }
          : { kind: trigger.kind, name: trigger.name },
      ),
      concurrency: {
        limit: Number.isFinite(def.concurrency.limit)
          ? def.concurrency.limit
          : null,
        onOverlap: def.concurrency.onOverlap,
      },
    }));
  }

  snapshot(): ProcessManagerInstance[] {
    return [...this.#instances.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map((instance) => ({ ...instance }));
  }

  inFlight(): CommandInstance[] {
    return [...this.#commands.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map((instance) => ({ ...instance, runIds: [...instance.runIds] }));
  }

  async #causedBy(command: Envelope): Promise<Envelope[]> {
    const caused: Envelope[] = [];
    for await (const event of this.#log.read({
      fromPosition: command.position,
    })) {
      if (
        event.causationId === command.id &&
        !isHandlerEnd(event) &&
        !CommandClaimed.is(event)
      ) {
        caused.push(event);
      }
    }
    return caused;
  }

  #settle(commandId: string, settled: Settled): void {
    this.#settled.set(commandId, settled);
    if (this.#settled.size > SETTLED_COMMANDS_KEPT) {
      const [oldest] = this.#settled.keys();
      this.#settled.delete(oldest!);
    }
    for (const waiter of this.#waiters.get(commandId) ?? []) {
      waiter(settled);
    }
  }

  #replay(event: Envelope): void {
    this.#position = event.position;
    this.#positionId = event.id;
    this.#foldInstance(event, "abandoned");
    this.#foldUnended(event);
    this.#scheduler.observe(event);
    if (this.#split) {
      this.#foldOpen(event);
    }
  }

  #observeElsewhere(event: Envelope): void {
    const { processManagerId } = event;
    if (processManagerId === undefined) {
      return;
    }
    const known = this.#instances.get(processManagerId);
    if (
      known !== undefined &&
      known.status !== "abandoned" &&
      !this.#elsewhere.has(processManagerId)
    ) {
      return;
    }
    this.#elsewhere.add(processManagerId);
    const record = this.#foldInstance(event, "running");
    if (record !== undefined && outcomeOf(record) !== undefined) {
      this.#ended(record);
    }
  }

  #foldUnended(event: Envelope): void {
    const { processManagerId } = event;
    if (processManagerId === undefined) {
      return;
    }
    if (
      ProcessManagerSucceeded.is(event) ||
      ProcessManagerFailed.is(event) ||
      ProcessManagerCancelled.is(event)
    ) {
      this.#unended.delete(processManagerId);
      return;
    }
    const name = processManagerNameFromOrigin(event.origin);
    const known = this.#unended.get(processManagerId);
    if (known === undefined) {
      this.#unended.set(processManagerId, {
        processManagerId,
        name: name ?? UNKNOWN_PROCESS_MANAGER_NAME,
        startedAtPosition: event.position,
        ...(event.causationId === undefined
          ? {}
          : { triggerEventId: event.causationId }),
      });
    } else if (
      known.name === UNKNOWN_PROCESS_MANAGER_NAME &&
      name !== undefined
    ) {
      known.name = name;
    }
  }

  #foldInstance(
    event: Envelope,
    status: "abandoned" | "running",
  ): ProcessManagerInstance | undefined {
    const { processManagerId } = event;
    if (processManagerId === undefined) {
      return undefined;
    }

    let known = this.#instances.get(processManagerId);
    if (known === undefined) {
      known = {
        processManagerId,
        name:
          processManagerNameFromOrigin(event.origin) ??
          UNKNOWN_PROCESS_MANAGER_NAME,
        status,
        startedAtPosition: event.position,
        triggerEventId: event.causationId,
      };
      this.#instances.set(processManagerId, known);
    } else {
      if (known.name === UNKNOWN_PROCESS_MANAGER_NAME) {
        known.name = processManagerNameFromOrigin(event.origin) ?? known.name;
      }
      if (known.status === "abandoned") {
        known.status = status;
      }
    }
    if (ProcessManagerSucceeded.is(event)) {
      known.status = "done";
      known.endedAtPosition = event.position;
    } else if (
      ProcessManagerFailed.is(event) ||
      ProcessManagerCancelled.is(event)
    ) {
      known.status = ProcessManagerCancelled.is(event) ? "cancelled" : "failed";
      known.endedAtPosition = event.position;
      known.error = event.payload.reason;
    }
    return known;
  }

  #route(event: Envelope): void {
    if (!this.#controller || this.#controller.signal.aborted) {
      return;
    }
    if (event.position <= this.#position) {
      return;
    }
    this.#position = event.position;
    this.#positionId = event.id;
    if (this.#adopting > 0) {
      this.#replay(event);
      this.#persist();
      for (const waiter of this.#reaching) {
        if (waiter.position <= event.position) {
          this.#reaching.delete(waiter);
          waiter.reached();
        }
      }
      return;
    }

    try {
      this.#foldUnended(event);
      this.#scheduler.observe(event);
      if (this.#split) {
        this.#foldOpen(event);
      }
      const handler =
        event.kind === "command" ? this.#handlers.get(event.type) : undefined;
      if (handler !== undefined) {
        this.#receive(handler, event);
      }
      this.#observe(event);
      this.#observeElsewhere(event);
      const triggered =
        event.kind === "event" ? (this.#byTrigger.get(event.type) ?? []) : [];
      for (const def of triggered) {
        if (this.#accepts(def, event)) {
          this.#trigger(def, event);
        }
      }
      if (CronTriggered.is(event)) {
        const def = this.#scheduled.get(event.payload.processManager);
        if (
          def &&
          !triggered.includes(def) &&
          processManagerTriggers(def).some(
            (trigger) =>
              trigger.kind === "cron" &&
              trigger.expression === event.payload.expression,
          ) &&
          this.#accepts(def, event)
        ) {
          this.#trigger(def, event);
        }
      }
      this.#watch(event);
    } catch (err) {
      this.#warn(
        `ReactionRouter failed to route "${event.type}": ${reason(err)}`,
      );
    }
    this.#persist();
  }

  #receive(def: HandlerDef, command: Envelope): void {
    if (!this.#runsLocally(def)) {
      if (this.#api) {
        this.#wait(command);
      }
      return;
    }
    const claims = this.#claims;
    if (claims === undefined) {
      this.#handle(def, command);
      return;
    }
    this.#wait(command);
    if (!this.#pinnedHere(def, command, claims) || this.#expired(command)) {
      return;
    }
    this.#claiming = this.#claiming.then(async () => {
      let won = false;
      try {
        won = await claims.claim(command);
      } catch (err) {
        this.#warn(
          `Claiming "${command.type}" (${command.id}) failed: ${reason(err)}`,
        );
      }
      if (!won || this.#controller === undefined) {
        return;
      }
      this.#unwait(command.id);
      this.#claimedHere.add(command.id);
      this.#handle(def, command);
    });
  }

  #pinnedHere(
    def: HandlerDef,
    command: Envelope,
    claims: CommandClaims,
  ): boolean {
    if (def.machine === undefined) {
      return true;
    }
    let pinned: string | undefined;
    try {
      pinned = def.machine(command, this.#machineContext);
    } catch (err) {
      this.#warn(
        `Handler for "${command.type}" could not name its machine: ${reason(err)}`,
      );
    }
    return pinned === undefined || pinned === claims.owner.machine;
  }

  #expired(command: Envelope): boolean {
    return Date.now() - command.timestamp.getTime() >= this.#claimDeadlineMs;
  }

  #wait(command: Envelope): void {
    if (this.#commands.has(command.id)) {
      return;
    }
    this.#remote.add(command.id);
    this.#commands.set(command.id, {
      commandId: command.id,
      command: command.type,
      status: "waiting",
      startedAtPosition: command.position,
      runIds: [],
    });
    if (this.#api) {
      this.#deadlines.set(command.id, command);
      this.#timers.set(
        claimKey(command.id),
        new Date(command.timestamp.getTime() + this.#claimDeadlineMs),
      );
    }
  }

  #unwait(commandId: string): void {
    this.#remote.delete(commandId);
    this.#commands.delete(commandId);
    this.#clearDeadline(commandId);
  }

  #clearDeadline(commandId: string): void {
    if (this.#deadlines.delete(commandId)) {
      this.#timers.clear(claimKey(commandId));
    }
  }

  #reject(command: Envelope): void {
    this.#deadlines.delete(command.id);
    if (this.#controller === undefined) {
      return;
    }
    const rejection = CommandRejected.create({
      commandId: command.id,
      command: command.type,
      reason: `No machine claimed the command within ${duration(this.#claimDeadlineMs)}.`,
    });
    this.#track(
      this.#log
        .append(rejection, {
          origin: "stelis",
          causationId: command.id,
          correlationId: command.correlationId,
          streamId: commandStream(command.id),
          expectedVersion: 0,
        })
        .then(
          () => {},
          (err: unknown) => {
            if (!(err instanceof ConcurrencyError)) {
              this.#warn(
                `Rejecting unclaimed "${command.type}" failed: ${reason(err)}`,
              );
            }
          },
        ),
    );
  }

  #observe(event: Envelope): void {
    if (CommandClaimed.is(event)) {
      const { commandId, machineId, machine } = event.payload;
      const instance = this.#remote.has(commandId)
        ? this.#commands.get(commandId)
        : undefined;
      if (instance !== undefined) {
        Object.assign(instance, { status: "running", machineId, machine });
        this.#clearDeadline(commandId);
      }
      return;
    }
    if (RunStarted.is(event)) {
      const commandId = event.payload.tags["commandId"];
      const instance =
        typeof commandId === "string" && this.#remote.has(commandId)
          ? this.#commands.get(commandId)
          : undefined;
      if (
        instance !== undefined &&
        !instance.runIds.includes(event.payload.runId)
      ) {
        instance.runIds.push(event.payload.runId);
      }
      return;
    }
    const ended = commandEnd(event);
    if (ended === undefined) {
      return;
    }
    if (this.#remote.has(ended.commandId)) {
      this.#unwait(ended.commandId);
    }
    if (!this.#settled.has(ended.commandId)) {
      this.#settle(ended.commandId, settledOf(ended.end));
    }
  }

  #accepts(def: RegisteredProcessManager, event: Envelope): boolean {
    if (def.where === undefined) {
      return true;
    }
    try {
      return def.where(event);
    } catch (err) {
      this.#warn(
        `Process manager "${def.name}" could not judge "${event.type}" as a trigger: ${reason(err)}`,
      );
      return false;
    }
  }

  #watch(event: Envelope): void {
    if (RunStarted.is(event)) {
      const watcher = this.#watchers.get(event.payload.runId);
      if (watcher?.matched !== undefined) {
        this.#settleStep(event.payload.runId, watcher);
      }
    }
    for (const [runId, watcher] of this.#watchers) {
      if (watcher.matched !== undefined) {
        continue;
      }
      let accepted = false;
      try {
        accepted = watcher.endOn(event, { runId });
      } catch (err) {
        this.#warn(
          `Step ${runId} could not judge "${event.type}" as its end: ${reason(err)}`,
        );
      }
      if (!accepted) {
        continue;
      }
      watcher.matched = event;
      this.#settleStep(runId, watcher);
    }
  }

  #settleStep(runId: string, watcher: StepWatcher): void {
    const { matched } = watcher;
    if (matched === undefined || watcher.settling) {
      return;
    }
    watcher.settling = true;
    void this.#runs
      .succeed(runId, { event: matched.type, eventId: matched.id })
      .catch((err) => {
        watcher.settling = false;
        if (err instanceof UnknownRun) {
          return;
        }
        this.#warn(
          `Step ${runId} matched "${matched.type}" but was not completed: ${reason(err)}`,
        );
      });
  }

  #admit(
    slot: string,
    concurrency: ResolvedConcurrency,
  ): "start" | "queue" | "ignore" {
    if ((this.#liveBySlot.get(slot)?.size ?? 0) < concurrency.limit) {
      return "start";
    }
    if (concurrency.onOverlap === "ignore") {
      return "ignore";
    }
    if (concurrency.onOverlap === "restart") {
      const queued = this.#queued.get(slot) ?? [];
      this.#queued.delete(slot);
      for (const waiting of queued) {
        waiting.supersede("Superseded by a newer trigger.");
      }
      for (const live of this.#liveBySlot.get(slot) ?? []) {
        live.cancellationReason = "Restarted by a newer trigger.";
        live.controller.abort();
      }
    }
    return "queue";
  }

  #enqueue(slot: string, waiting: Waiting): void {
    appendTo(this.#queued, slot, waiting);
  }

  #occupy(slot: string): Live {
    const live: Live = { controller: new AbortController(), appended: false };
    this.#live.add(live);
    const running = this.#liveBySlot.get(slot) ?? new Set();
    running.add(live);
    this.#liveBySlot.set(slot, running);
    return live;
  }

  #release(slot: string, live: Live, concurrency: ResolvedConcurrency): void {
    this.#live.delete(live);
    const running = this.#liveBySlot.get(slot);
    running?.delete(live);
    if (running?.size === 0) {
      this.#liveBySlot.delete(slot);
    }
    if (this.#controller === undefined) {
      return;
    }
    if ((this.#liveBySlot.get(slot)?.size ?? 0) >= concurrency.limit) {
      return;
    }
    const queue = this.#queued.get(slot);
    const next = queue?.shift();
    if (queue?.length === 0) {
      this.#queued.delete(slot);
    }
    next?.start();
  }

  #handle(def: HandlerDef, command: Envelope): void {
    const concurrency = def.concurrency ?? DEFAULT_CONCURRENCY;
    const lineage = this.#lineage(handlerOrigin(def.trigger.name), command);
    let slot: string;
    try {
      slot = slotOf(`command\u0000${def.trigger.name}`, concurrency, command);
    } catch (err) {
      void this.#end(command, lineage, {
        status: "rejected",
        reason: `Could not compute the concurrency key: ${reason(err)}`,
      });
      return;
    }
    const decision = this.#admit(slot, concurrency);
    if (decision === "ignore") {
      void this.#end(command, lineage, {
        status: "rejected",
        reason: "Ignored because the concurrency limit was reached.",
      });
      return;
    }
    const instance: CommandInstance = {
      commandId: command.id,
      command: command.type,
      status: "queued",
      startedAtPosition: command.position,
      runIds: [],
      ...(this.#claimedHere.has(command.id) ? this.#claims?.owner : {}),
    };
    this.#commands.set(command.id, instance);
    const start = () =>
      this.#startHandler(def, command, slot, concurrency, instance, lineage);
    if (decision === "start") {
      start();
      return;
    }
    this.#enqueue(slot, {
      start,
      supersede: (why) => {
        this.#commands.delete(command.id);
        void this.#end(command, lineage, {
          status: "failed",
          reason: why,
          cancelled: true,
        });
      },
    });
  }

  #startHandler(
    def: HandlerDef,
    command: Envelope,
    slot: string,
    concurrency: ResolvedConcurrency,
    instance: CommandInstance,
    lineage: Lineage,
  ): void {
    instance.status = "running";
    const live = this.#occupy(slot);
    const { signal } = live.controller;
    const cancelled = (why: string) =>
      this.#end(command, lineage, {
        status: "failed",
        reason: why,
        cancelled: true,
      });
    const threw = async (err: unknown) => {
      if (signal.aborted) {
        return cancelled(live.cancellationReason ?? STOPPED);
      }
      if (err instanceof StepCancelled) {
        return cancelled(err.data.reason);
      }
      const why = reason(err);
      this.#warn(`Handler for "${def.trigger.name}" failed: ${why}`);
      await this.#end(command, lineage, {
        status: live.appended ? "failed" : "rejected",
        reason: why,
      });
    };

    this.#run({
      trigger: command,
      live,
      call: (resolved) => {
        const ctx = this.#handlerContext(def, resolved, live, instance);
        return withSender(ctx.sendCommand, () => def.handler(resolved, ctx));
      },
      returned: async (value) => {
        if (signal.aborted) {
          return cancelled(live.cancellationReason ?? STOPPED);
        }
        const result = isJsonObject(value) ? value : undefined;
        const parsed =
          value === undefined
            ? undefined
            : def.trigger.result?.safeParse(result);
        if (parsed !== undefined && !parsed.success) {
          return threw(
            new Error(
              `Handler for "${def.trigger.name}" returned no valid result: ${z.prettifyError(parsed.error)}`,
            ),
          );
        }
        await this.#end(command, lineage, {
          status: "done",
          ...(result ? { result } : {}),
        });
      },
      threw,
      cleanup: () => {
        live.controller.abort();
        this.#commands.delete(command.id);
        this.#release(slot, live, concurrency);
      },
    });
  }

  async #end(
    command: Envelope,
    lineage: Lineage,
    end:
      | { status: "done"; result?: Record<string, unknown> }
      | { status: "rejected" | "failed"; reason: string; cancelled?: true },
  ): Promise<void> {
    const pending = commandEndEvent(command, end);
    const claimed = this.#claimedHere.delete(command.id);
    const recorded = this.#recordEnd(
      pending,
      claimed
        ? {
            ...lineage,
            streamId: commandStream(command.id),
            expectedVersion: 1,
          }
        : lineage,
    ).then((written) => {
      if (!written) {
        return;
      }
      const { cancelled: _, ...settled } = end as typeof end & {
        cancelled?: true;
      };
      this.#settle(command.id, settled);
    });
    this.#track(recorded);
    await recorded;
  }

  #trigger(def: RegisteredProcessManager, trigger: Envelope): void {
    let slot: string;
    try {
      slot = slotOf(
        `process-manager\u0000${def.name}`,
        def.concurrency,
        trigger,
      );
    } catch (err) {
      this.#warn(
        `Process manager "${def.name}" could not compute the concurrency key for "${trigger.type}": ${reason(err)}`,
      );
      return;
    }
    if (def.debounce === undefined) {
      this.#admitTrigger(def, trigger, slot);
      return;
    }
    this.#debounce(def, trigger, slot, new Date(Date.now() + def.debounce));
  }

  #debounce(
    def: RegisteredProcessManager,
    trigger: Envelope,
    slot: string,
    at: Date,
  ): void {
    this.#debounced.set(slot, { def, trigger, at });
    this.#timers.set(debounceKey(slot), at);
  }

  #fireDebounced(slot: string): void {
    const waiting = this.#debounced.get(slot);
    if (waiting === undefined) {
      return;
    }
    this.#debounced.delete(slot);
    this.#timers.clear(debounceKey(slot));
    if (this.#controller === undefined) {
      return;
    }
    const { def, trigger } = waiting;
    try {
      this.#admitTrigger(def, trigger, slot);
    } catch (err) {
      this.#warn(
        `Process manager "${def.name}" failed to start on "${trigger.type}": ${reason(err)}`,
      );
    }
    this.#persist();
  }

  #admitTrigger(
    def: RegisteredProcessManager,
    trigger: Envelope,
    slot: string,
    resumed?: Resumed,
  ): void {
    const live = this.#liveBySlot.get(slot)?.size ?? 0;
    const resumedDecision = live < def.concurrency.limit ? "start" : "queue";
    const decision =
      resumed === undefined
        ? this.#admit(slot, def.concurrency)
        : resumedDecision;
    if (decision === "ignore") {
      return;
    }
    const record = this.#newRecord(def, trigger, resumed?.processManagerId);
    this.#pending.set(record.processManagerId, { def, trigger });
    const start = () =>
      this.#spawn(def, trigger, slot, record, resumed?.sent ?? []);
    if (decision === "start") {
      start();
      return;
    }
    record.status = "queued";
    this.#enqueue(slot, {
      start,
      supersede: (why) => {
        this.#pending.delete(record.processManagerId);
        record.status = "cancelled";
        record.error = why;
        record.endedAtPosition = this.#position;
        this.#ended(record);
        this.#persist();
      },
    });
  }

  #spawn(
    def: RegisteredProcessManager,
    trigger: Envelope,
    slot: string,
    record: ProcessManagerInstance,
    sent: readonly Envelope[],
  ): void {
    record.status = "running";
    const live = this.#occupy(slot);
    const { signal } = live.controller;
    const lineage = this.#lineage(
      processManagerOrigin(def.name),
      trigger,
      record.processManagerId,
    );
    const ids = { processManagerId: record.processManagerId, name: def.name };

    this.#run({
      trigger,
      live,
      call: (resolved) => {
        const log = this.#logger(
          record.processManagerId,
          `process manager "${def.name}" (${record.processManagerId})`,
        );
        const ctx: ProcessManagerContext = {
          attachments: this.#attachments,
          getState: this.#getState,
          log,
          sendCommand: this.#sender(lineage, live, sent),
          signal,
          processManagerId: record.processManagerId,
        };
        return withSender(ctx.sendCommand, () => def.handler(resolved, ctx));
      },
      returned: async () => {
        if (signal.aborted) {
          return this.#stopped(record, lineage, live);
        }
        record.status = "done";
        record.endedAtPosition = this.#position;
        await this.#recordEnd(ProcessManagerSucceeded.create(ids), lineage);
        this.#ended(record);
      },
      threw: async (err) => {
        if (signal.aborted) {
          return this.#stopped(record, lineage, live);
        }
        const why = reason(err);
        record.status = "failed";
        record.endedAtPosition = this.#position;
        record.error = why;
        this.#warn(
          `Process manager "${record.name}" instance ${record.processManagerId} failed: ${why}`,
        );
        await this.#recordEnd(
          ProcessManagerFailed.create({ ...ids, reason: why }),
          lineage,
        );
        this.#ended(record);
      },
      cleanup: () => {
        this.#pending.delete(record.processManagerId);
        this.#release(slot, live, def.concurrency);
        this.#persist();
      },
    });
  }

  async #stopped(
    record: ProcessManagerInstance,
    lineage: Lineage,
    live: Live,
  ): Promise<void> {
    const why = live.cancellationReason;
    if (why === undefined) {
      record.status = "abandoned";
      this.#ended(record);
      return;
    }
    record.status = "cancelled";
    record.error = why;
    record.endedAtPosition = this.#position;
    await this.#recordEnd(
      ProcessManagerCancelled.create({
        processManagerId: record.processManagerId,
        name: record.name,
        reason: why,
      }),
      lineage,
    );
    this.#ended(record);
  }

  #newRecord(
    def: RegisteredProcessManager,
    trigger: Envelope,
    processManagerId = uuidv7(),
  ): ProcessManagerInstance {
    const record: ProcessManagerInstance = {
      processManagerId,
      name: def.name,
      status: "running",
      startedAtPosition: trigger.position,
      triggerEventId: trigger.id,
    };
    this.#instances.set(record.processManagerId, record);
    return record;
  }

  #run(job: Job): void {
    const { trigger, live } = job;
    const { signal } = live.controller;
    const run: Promise<void> = Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return job.call(trigger);
      })
      .then(
        (value) => job.returned(value),
        (err: unknown) => job.threw(err),
      )
      .catch((err: unknown) => {
        this.#warn(`"${trigger.type}" could not end: ${reason(err)}`);
      })
      .finally(() => {
        this.#running.delete(run);
        job.cleanup();
      });
    this.#running.add(run);
  }

  #track(work: Promise<void>): void {
    const tracked = work.finally(() => this.#running.delete(tracked));
    this.#running.add(tracked);
  }

  #sender(
    lineage: Lineage,
    live: Live,
    sent: readonly Envelope[] = [],
  ): SendCommand {
    let replayed = 0;
    return (async (command: PendingCommand, options?: { await?: boolean }) => {
      live.controller.signal.throwIfAborted();
      const earlier = sent[replayed];
      if (earlier !== undefined) {
        replayed++;
        if (earlier.type !== command.type) {
          throw new Error(
            `The body sent "${command.type}" where its earlier call sent "${earlier.type}" (${earlier.id}). ` +
              "A process manager body sends the same commands in the same order on every call.",
          );
        }
        live.appended = true;
        if (options?.await === false) {
          return earlier;
        }
        if (!this.handles(command.type)) {
          return { command: earlier, status: "pending", caused: [] };
        }
        await this.#settleFromLog(earlier);
        return this.awaitCommand(earlier, live.controller.signal);
      }
      const [envelope] = await this.#log.append(command, lineage);
      live.appended = true;
      if (options?.await === false) {
        return envelope!;
      }
      if (!this.handles(command.type)) {
        return { command: envelope!, status: "pending", caused: [] };
      }
      return this.awaitCommand(envelope!, live.controller.signal);
    }) as SendCommand;
  }

  async #settleFromLog(command: Envelope): Promise<void> {
    if (this.#settled.has(command.id)) {
      return;
    }
    for await (const entry of this.#log.read({
      fromPosition: command.position,
      types: END_TYPES,
    })) {
      const ended = commandEnd(entry);
      if (ended?.commandId !== command.id) {
        continue;
      }
      if (!this.#settled.has(command.id)) {
        this.#settle(command.id, settledOf(ended.end));
      }
      return;
    }
  }

  #logger(key: string, source: string): HandlerContext["log"] {
    const record = this.#recordOutput;
    if (record === undefined) {
      return () => {};
    }
    let started = false;
    return (...values) => {
      if (!started) {
        record(key, note(source));
      }
      started = true;
      record(key, `${values.map(logText).join(" ")}\n`);
    };
  }

  #lineage(
    origin: string,
    trigger: Envelope,
    processManagerId?: string,
  ): Lineage {
    return {
      origin,
      processManagerId,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
    };
  }

  #emitter(lineage: Lineage, live: Live): Emit {
    return async (pending, options) => {
      const [envelope] = await this.#log.append(pending, {
        ...lineage,
        ...options,
      });
      live.appended = true;
      return envelope!;
    };
  }

  #handlerContext(
    def: HandlerDef,
    command: Envelope,
    live: Live,
    instance: CommandInstance,
  ): HandlerContext | RunHandlerContext {
    const { signal } = live.controller;
    const name = def.trigger.name;
    const lineage = this.#lineage(handlerOrigin(name), command);
    const execute = (async (spec: ExecuteSpec) => {
      if (signal.aborted) {
        throw new Error(`Command ${command.id} (${name}) is cancelled.`);
      }
      live.appended = true;
      let watched: string | undefined;
      const { endOn } = spec;
      const stepCommand: StepCommand =
        endOn === undefined
          ? spec.command
          : async ({ runId }) => {
              watched = runId;
              this.#watchers.set(runId, { endOn });
              return typeof spec.command === "function"
                ? spec.command({ runId })
                : spec.command;
            };
      try {
        const execution = await this.#executor.run(
          {
            commandId: command.id,
            handler: name,
            command: stepCommand,
            tags: spec.tags,
            cwd: spec.cwd,
            reopen: spec.reopen,
            endOn,
            keepAlive: spec.keepAlive,
            lineage,
          },
          { signal, onStarted: (runId) => instance.runIds.push(runId) },
        );
        const { status, data } = execution.outcome;
        if (endOn === undefined) {
          return stepExit(execution);
        }
        if (status !== "succeeded") {
          return { ...data, status };
        }
        return {
          status,
          entry:
            watched === undefined
              ? undefined
              : this.#watchers.get(watched)?.matched,
        };
      } finally {
        if (watched !== undefined) {
          this.#watchers.delete(watched);
        }
      }
    }) as Execute;

    return {
      attachments: this.#attachments,
      bot: this.#botOf(command),
      getState: this.#getState,
      emit: this.#emitter(lineage, live),
      ...(def[STARTS_RUNS] ? { execute } : {}),
      ...(this.#host === undefined ? {} : { [STELIS_HOST]: this.#host }),
      log: this.#logger(command.id, `handler for ${name} (${command.id})`),
      runs: this.#runs,
      sendCommand: this.#sender(lineage, live),
      signal,
      kill: (runId) => this.#executor.kill(runId),
    };
  }

  #botOf(command: Envelope): string | undefined {
    const run =
      command.runId === undefined
        ? undefined
        : this.#machineContext.runs.find(command.runId);
    return run?.runType === BOT_SESSION_RUN_TYPE &&
      typeof run.tags.bot === "string"
      ? run.tags.bot
      : undefined;
  }

  async #recordEnd(
    pending: PendingEvent,
    options: Lineage & Pick<AppendOptions, "streamId" | "expectedVersion">,
  ): Promise<boolean> {
    try {
      await this.#log.append(pending, options);
    } catch (err) {
      if (err instanceof ConcurrencyError) {
        return false;
      }
      this.#warn(
        `"${options.origin}" could not record its end: ${reason(err)}`,
      );
    }
    return true;
  }

  #ended(record: ProcessManagerInstance): void {
    const outcome = outcomeOf(record);
    if (outcome === undefined) {
      return;
    }
    for (const waiter of this.#outcomeWaiters.get(record.processManagerId) ??
      []) {
      waiter(outcome);
    }
  }
}

const DEFAULT_CONCURRENCY: ResolvedConcurrency = {
  limit: 1,
  onOverlap: "queue",
};

interface OpenCommand {
  def: HandlerDef;
  command: Envelope;
  claimedBy?: { machineId: string; machine: string };
  runIds: string[];
}

function claimKey(commandId: string): string {
  return `${CLAIM_KEY}${commandId}`;
}

function debounceKey(slot: string): string {
  return `${DEBOUNCE_KEY}${slot}`;
}

function settledOf(end: CommandEnd): Settled {
  const { cancelled: _, ...settled } = end as CommandEnd & {
    cancelled?: true;
  };
  return settled;
}

function duration(ms: number): string {
  const unit = (count: number, name: string) =>
    `${count} ${name}${count === 1 ? "" : "s"}`;
  if (ms % 60_000 === 0) {
    return unit(ms / 60_000, "minute");
  }
  if (ms % 1_000 === 0) {
    return unit(ms / 1_000, "second");
  }
  return `${ms} ms`;
}

function slotOf(
  base: string,
  concurrency: Concurrency,
  trigger: Envelope,
): string {
  const { key } = concurrency;
  return key === undefined ? base : `${base}\u0000${String(key(trigger))}`;
}

function appendTo<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function outcomeOf(
  record: ProcessManagerInstance,
): ProcessManagerOutcome | undefined {
  const base = { processManagerId: record.processManagerId, name: record.name };
  switch (record.status) {
    case "done":
      return { ...base, status: "succeeded" };
    case "failed":
      return {
        ...base,
        status: "failed",
        ...(record.error === undefined ? {} : { reason: record.error }),
      };
    case "cancelled":
      return { ...base, status: "cancelled", reason: record.error };
    case "abandoned":
      return {
        ...base,
        status: "abandoned",
        reason: "The instance did not survive a restart.",
      };
    default:
      return undefined;
  }
}

function awaitKeyed<T>(
  waiters: Map<string, Set<(value: T | undefined) => void>>,
  key: string,
  signal: AbortSignal,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(undefined);
      return;
    }
    const set = waiters.get(key) ?? new Set();
    waiters.set(key, set);
    const waiter = (value: T | undefined) => {
      set.delete(waiter);
      if (set.size === 0) {
        waiters.delete(key);
      }
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => waiter(undefined);
    set.add(waiter);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function logText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Error) {
    return value.stack ?? value.message;
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function completion(
  runs: ReactionRouterOptions["runs"],
): HandlerContext["runs"] {
  const report =
    (kind: "succeed" | "fail") =>
    async (
      runId: string,
      data: Record<string, unknown> = {},
    ): Promise<void> => {
      if (runs === undefined) {
        throw new Error("This app cannot complete runs from a handler.");
      }
      await runs[kind](runId, data);
    };
  return { succeed: report("succeed"), fail: report("fail") };
}

function stepExit({ runId, outcome, output = "" }: StepExecution): StepExit {
  const { exitCode } = outcome.data;
  if (typeof exitCode === "number") {
    return { runId, exitCode, output };
  }
  return { runId, exitCode: outcome.status === "succeeded" ? 0 : 1, output };
}

function commandEndEvent(
  command: Envelope,
  end:
    | { status: "done"; result?: Record<string, unknown> }
    | { status: "rejected" | "failed"; reason: string; cancelled?: true },
) {
  const ids = { commandId: command.id, command: command.type };
  if (end.status === "done") {
    return CommandHandled.create({
      ...ids,
      ...(end.result ? { result: end.result } : {}),
    });
  }
  if (end.status === "rejected") {
    return CommandRejected.create({ ...ids, reason: end.reason });
  }
  return CommandFailed.create({
    ...ids,
    reason: end.reason,
    ...(end.cancelled ? { cancelled: end.cancelled } : {}),
  });
}
