import { createLogGetState } from "../events/get-state.js";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope, PendingEvent } from "../events/event.js";
import type { CommandOutcome, PendingCommand } from "../events/command.js";
import type { EventLog } from "../events/event-log.js";
import {
  CronTriggered,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  ProcessManagerCancelled,
  ProcessManagerFailed,
  ProcessManagerSucceeded,
} from "../system/stelis-events.js";
import { isHandlerEnd } from "../system/command-end.js";
import { UnknownProcessManager, UnknownRun } from "./errors.js";
import type { WarningHook } from "./run-board.js";
import {
  endsRun,
  handlerOrigin,
  isQueryHandler,
  processManagerNameFromOrigin,
  processManagerOrigin,
  processManagerTriggers,
  registerProcessManagers,
  StepCancelled,
  type Concurrency,
  type Emit,
  type Execute,
  type ExecuteSpec,
  type GetState,
  type HandlerContext,
  type HandlerDef,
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
  type StepExit,
  type StepExecutor,
} from "./reaction.js";
import { reason } from "../../shared/reason.js";
import { CronScheduler } from "./cron-scheduler.js";
import { note } from "./run-log-recorder.js";
import type { SessionLauncher } from "../sessions/session-launcher.js";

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

/** A command whose handler has not ended yet, with the runs its steps started. */
export interface CommandInstance {
  commandId: string;
  command: string;
  status: "queued" | "running";
  startedAtPosition: number;
  runIds: string[];
}

export const UNKNOWN_PROCESS_MANAGER_NAME = "unknown";

const SETTLED_COMMANDS_KEPT = 100;

const STOPPED = "stelis stopped before the command finished.";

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
  timer: ReturnType<typeof setTimeout>;
  fire(): void;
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
  };
  sessions?: Pick<SessionLauncher, "run">;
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
  readonly #sessions: ReactionRouterOptions["sessions"];
  readonly #processManagers: readonly RegisteredProcessManager[];
  readonly #scheduler: CronScheduler;
  readonly #scheduled = new Map<string, RegisteredProcessManager>();
  readonly #executor: StepExecutor;
  readonly #warn: WarningHook;
  readonly #recordOutput: ReactionRouterOptions["recordOutput"];
  readonly #byTrigger = new Map<string, RegisteredProcessManager[]>();
  readonly #handlers = new Map<string, HandlerDef>();
  readonly #instances = new Map<string, ProcessManagerInstance>();
  readonly #commands = new Map<string, CommandInstance>();
  readonly #live = new Set<Live>();
  readonly #liveBySlot = new Map<string, Set<Live>>();
  readonly #queued = new Map<string, Waiting[]>();
  readonly #debounced = new Map<string, Debounced>();
  readonly #running = new Set<Promise<void>>();
  readonly #watchers = new Map<string, StepWatcher>();
  readonly #settled = new Map<string, Settled>();
  readonly #waiters = new Map<string, Set<(settled: Settled | undefined) => void>>();
  readonly #outcomeWaiters = new Map<
    string,
    Set<(outcome: ProcessManagerOutcome | undefined) => void>
  >();
  #position = 0;
  #controller: AbortController | undefined;
  #following: Promise<void> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(options: ReactionRouterOptions) {
    this.#log = options.log;
    this.#getState = options.getState ?? createLogGetState(options.log);
    this.#attachments = options.attachments;
    this.#runs = completion(options.runs);
    this.#executor = options.executor;
    this.#sessions = options.sessions;
    this.#warn = options.warn ?? noop;
    this.#recordOutput = options.recordOutput;

    this.#processManagers = registerProcessManagers(options.processManagers ?? {});
    this.#scheduler = new CronScheduler(this.#log, this.#processManagers, this.#warn);
    for (const def of this.#processManagers) {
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
  }

  /**
   * Replays history, then follows the live tail. In-flight process managers
   * are deliberately not recovered: a handler's continuation is not in the
   * log, so every process manager id in history is recorded `abandoned`.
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
        signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
    }

    for await (const event of this.#log.read({ kinds: ["event", "command"] })) {
      this.#abandon(event);
    }

    this.#following = this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`ReactionRouter live tail stopped: ${reason(err)}`);
    });
    this.#scheduler.start(controller.signal);
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      fromPosition: this.#position,
      signal,
      kinds: ["event", "command"],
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
    for (const { timer } of this.#debounced.values()) {
      clearTimeout(timer);
    }
    this.#debounced.clear();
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
      while (this.#running.size > 0) {
        await Promise.allSettled([...this.#running]);
      }
    })();
    return this.#stopping;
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
    const waiting = [...this.#debounced.values()];
    for (const { timer, fire } of waiting) {
      clearTimeout(timer);
      fire();
    }
    return waiting.length > 0;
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
   * Resolves once the command's handler has returned or thrown, with what it
   * appended; `pending` when `signal` fires first. The command must already be
   * in the log.
   */
  async awaitCommand(command: Envelope, signal: AbortSignal): Promise<CommandOutcome> {
    const settled =
      this.#settled.get(command.id) ?? (await awaitKeyed(this.#waiters, command.id, signal));
    if (settled === undefined) {
      return { command, status: "pending", caused: [] };
    }
    return {
      command,
      ...settled,
      caused: settled.status === "rejected" ? [] : await this.#causedBy(command),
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
        limit: Number.isFinite(def.concurrency.limit) ? def.concurrency.limit : null,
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
    for await (const event of this.#log.read({ fromPosition: command.position })) {
      if (event.causationId === command.id && !isHandlerEnd(event)) {
        caused.push(event);
      }
    }
    return caused;
  }

  #settle(command: Envelope, settled: Settled): void {
    this.#settled.set(command.id, settled);
    if (this.#settled.size > SETTLED_COMMANDS_KEPT) {
      const [oldest] = this.#settled.keys();
      this.#settled.delete(oldest!);
    }
    for (const waiter of this.#waiters.get(command.id) ?? []) {
      waiter(settled);
    }
  }

  #abandon(event: Envelope): void {
    this.#position = Math.max(this.#position, event.position);
    const { processManagerId } = event;
    if (processManagerId === undefined) {
      return;
    }

    let known = this.#instances.get(processManagerId);
    if (known === undefined) {
      known = {
        processManagerId,
        name: processManagerNameFromOrigin(event.origin) ?? UNKNOWN_PROCESS_MANAGER_NAME,
        status: "abandoned",
        startedAtPosition: event.position,
        triggerEventId: event.causationId,
      };
      this.#instances.set(processManagerId, known);
    } else if (known.name === UNKNOWN_PROCESS_MANAGER_NAME) {
      known.name = processManagerNameFromOrigin(event.origin) ?? known.name;
    }
    if (ProcessManagerSucceeded.is(event)) {
      known.status = "done";
      known.endedAtPosition = event.position;
    } else if (ProcessManagerFailed.is(event) || ProcessManagerCancelled.is(event)) {
      known.status = ProcessManagerCancelled.is(event) ? "cancelled" : "failed";
      known.endedAtPosition = event.position;
      known.error = event.payload.reason;
    }
  }

  #route(event: Envelope): void {
    if (!this.#controller || this.#controller.signal.aborted) {
      return;
    }
    if (event.position <= this.#position) {
      return;
    }
    this.#position = event.position;

    try {
      const handler = event.kind === "command" ? this.#handlers.get(event.type) : undefined;
      if (handler !== undefined) {
        this.#handle(handler, event);
      }
      const triggered = event.kind === "event" ? (this.#byTrigger.get(event.type) ?? []) : [];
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
            (trigger) => trigger.kind === "cron" && trigger.expression === event.payload.expression,
          ) &&
          this.#accepts(def, event)
        ) {
          this.#trigger(def, event);
        }
      }
      this.#watch(event);
    } catch (err) {
      this.#warn(`ReactionRouter failed to route "${event.type}": ${reason(err)}`);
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
        this.#warn(`Step ${runId} could not judge "${event.type}" as its end: ${reason(err)}`);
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
    void this.#runs.succeed(runId, { event: matched.type, eventId: matched.id }).catch((err) => {
      watcher.settling = false;
      if (err instanceof UnknownRun) {
        return;
      }
      this.#warn(`Step ${runId} matched "${matched.type}" but was not completed: ${reason(err)}`);
    });
  }

  #admit(slot: string, concurrency: ResolvedConcurrency): "start" | "queue" | "ignore" {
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
    };
    this.#commands.set(command.id, instance);
    const start = () => this.#startHandler(def, command, slot, concurrency, instance, lineage);
    if (decision === "start") {
      start();
      return;
    }
    this.#enqueue(slot, {
      start,
      supersede: (why) => {
        this.#commands.delete(command.id);
        void this.#end(command, lineage, { status: "failed", reason: why, cancelled: true });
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
      this.#end(command, lineage, { status: "failed", reason: why, cancelled: true });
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
      call: (resolved) =>
        def.handler(resolved, this.#handlerContext(def, resolved, live, instance)),
      returned: async (value) => {
        if (signal.aborted) {
          return cancelled(live.cancellationReason ?? STOPPED);
        }
        const result = isJsonObject(value) ? value : undefined;
        const parsed = value === undefined ? undefined : def.trigger.result?.safeParse(result);
        if (parsed !== undefined && !parsed.success) {
          return threw(
            new Error(
              `Handler for "${def.trigger.name}" returned no valid result: ${z.prettifyError(parsed.error)}`,
            ),
          );
        }
        await this.#end(command, lineage, { status: "done", ...(result ? { result } : {}) });
      },
      threw,
      cleanup: () => {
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
    const ids = { commandId: command.id, command: command.type };
    const pending =
      end.status === "done"
        ? CommandHandled.create({ ...ids, ...(end.result ? { result: end.result } : {}) })
        : end.status === "rejected"
          ? CommandRejected.create({ ...ids, reason: end.reason })
          : CommandFailed.create({
              ...ids,
              reason: end.reason,
              ...(end.cancelled ? { cancelled: end.cancelled } : {}),
            });
    const recorded = this.#recordEnd(pending, lineage).then(() => {
      const { cancelled: _, ...settled } = end as typeof end & { cancelled?: true };
      this.#settle(command, settled);
    });
    this.#track(recorded);
    await recorded;
  }

  #trigger(def: RegisteredProcessManager, trigger: Envelope): void {
    let slot: string;
    try {
      slot = slotOf(`process-manager\u0000${def.name}`, def.concurrency, trigger);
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
    clearTimeout(this.#debounced.get(slot)?.timer);
    const fire = () => {
      this.#debounced.delete(slot);
      if (this.#controller === undefined) {
        return;
      }
      try {
        this.#admitTrigger(def, trigger, slot);
      } catch (err) {
        this.#warn(
          `Process manager "${def.name}" failed to start on "${trigger.type}": ${reason(err)}`,
        );
      }
    };
    this.#debounced.set(slot, { timer: setTimeout(fire, def.debounce), fire });
  }

  #admitTrigger(def: RegisteredProcessManager, trigger: Envelope, slot: string): void {
    const decision = this.#admit(slot, def.concurrency);
    if (decision === "ignore") {
      return;
    }
    const record = this.#newRecord(def, trigger);
    const start = () => this.#spawn(def, trigger, slot, record);
    if (decision === "start") {
      start();
      return;
    }
    record.status = "queued";
    this.#enqueue(slot, {
      start,
      supersede: (why) => {
        record.status = "cancelled";
        record.error = why;
        record.endedAtPosition = this.#position;
        this.#ended(record);
      },
    });
  }

  #spawn(
    def: RegisteredProcessManager,
    trigger: Envelope,
    slot: string,
    record: ProcessManagerInstance,
  ): void {
    record.status = "running";
    const live = this.#occupy(slot);
    const { signal } = live.controller;
    const lineage = this.#lineage(processManagerOrigin(def.name), trigger, record.processManagerId);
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
          sendCommand: this.#sender(lineage, live),
          signal,
          processManagerId: record.processManagerId,
        };
        return def.handler(resolved, ctx);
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
        await this.#recordEnd(ProcessManagerFailed.create({ ...ids, reason: why }), lineage);
        this.#ended(record);
      },
      cleanup: () => this.#release(slot, live, def.concurrency),
    });
  }

  async #stopped(record: ProcessManagerInstance, lineage: Lineage, live: Live): Promise<void> {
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

  #newRecord(def: RegisteredProcessManager, trigger: Envelope): ProcessManagerInstance {
    const record: ProcessManagerInstance = {
      processManagerId: uuidv7(),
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

  #sender(lineage: Lineage, live: Live): SendCommand {
    return (async (command: PendingCommand, options?: { await?: boolean }) => {
      live.controller.signal.throwIfAborted();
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

  #lineage(origin: string, trigger: Envelope, processManagerId?: string): Lineage {
    return {
      origin,
      processManagerId,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
    };
  }

  #emitter(lineage: Lineage, live: Live): Emit {
    return async (pending) => {
      live.appended = true;
      const [envelope] = await this.#log.append(pending, lineage);
      return envelope!;
    };
  }

  #handlerContext(
    def: HandlerDef,
    command: Envelope,
    live: Live,
    instance: CommandInstance,
  ): HandlerContext {
    const { signal } = live.controller;
    const name = def.trigger.name;
    const lineage = this.#lineage(handlerOrigin(name), command);
    const execute = (async (spec: ExecuteSpec<z.ZodRawShape | undefined>) => {
      if (signal.aborted) {
        throw new Error(`Command ${command.id} (${name}) is cancelled.`);
      }
      if (spec.endOn !== undefined && spec.result !== undefined) {
        throw new TypeError(
          `Handler for "${name}" step cannot both report a result and end on an entry.`,
        );
      }
      live.appended = true;
      let watched: string | undefined;
      const endOn =
        spec.endOn === undefined || typeof spec.endOn === "function"
          ? spec.endOn
          : endsRun(spec.endOn);
      const stepCommand: StepCommand =
        endOn === undefined
          ? spec.command
          : async ({ runId }) => {
              watched = runId;
              this.#watchers.set(runId, { endOn });
              return typeof spec.command === "function" ? spec.command({ runId }) : spec.command;
            };
      try {
        const execution = await this.#executor.run(
          {
            commandId: command.id,
            handler: name,
            command: stepCommand,
            tags: spec.tags,
            cwd: spec.cwd,
            result: spec.result === undefined ? undefined : z.object(spec.result),
            reopen: spec.reopen,
            endOn,
            keepAlive: spec.keepAlive,
            lineage,
          },
          { signal, onStarted: (runId) => instance.runIds.push(runId) },
        );
        const { status, data } = execution.outcome;
        if (endOn === undefined) {
          return spec.result === undefined ? stepExit(execution) : { ...data, status };
        }
        if (status !== "succeeded") {
          return { ...data, status };
        }
        return {
          status,
          entry: watched === undefined ? undefined : this.#watchers.get(watched)?.matched,
        };
      } finally {
        if (watched !== undefined) {
          this.#watchers.delete(watched);
        }
      }
    }) as Execute;
    const kill = (runId: string) => this.#executor.kill(runId);

    return {
      attachments: this.#attachments,
      getState: this.#getState,
      emit: this.#emitter(lineage, live),
      execute,
      log: this.#logger(command.id, `handler for ${name} (${command.id})`),
      runs: this.#runs,
      sendCommand: this.#sender(lineage, live),
      signal,
      kill,
      runSession: async (type, options) => {
        if (this.#sessions === undefined) {
          throw new Error(`Handler for "${name}" starts a session, but no sessions are set up.`);
        }
        return await this.#sessions.run({ execute, kill }, type, options);
      },
    };
  }

  async #recordEnd(pending: PendingEvent, lineage: Lineage): Promise<void> {
    try {
      await this.#log.append(pending, lineage);
    } catch (err) {
      this.#warn(`"${lineage.origin}" could not record its end: ${reason(err)}`);
    }
  }

  #ended(record: ProcessManagerInstance): void {
    const outcome = outcomeOf(record);
    if (outcome === undefined) {
      return;
    }
    for (const waiter of this.#outcomeWaiters.get(record.processManagerId) ?? []) {
      waiter(outcome);
    }
  }
}

const DEFAULT_CONCURRENCY: ResolvedConcurrency = { limit: 1, onOverlap: "queue" };

function slotOf(base: string, concurrency: Concurrency, trigger: Envelope): string {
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

function outcomeOf(record: ProcessManagerInstance): ProcessManagerOutcome | undefined {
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
      return { ...base, status: "abandoned", reason: "The instance did not survive a restart." };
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

function logText(value: unknown): string {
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

function completion(runs: ReactionRouterOptions["runs"]): HandlerContext["runs"] {
  const report =
    (kind: "succeed" | "fail") =>
    async (runId: string, data: Record<string, unknown> = {}): Promise<void> => {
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
