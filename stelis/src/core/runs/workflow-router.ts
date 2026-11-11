import { createLogGetState } from "../events/get-state.js";
import type { SecretMemo } from "../events/secret-ref.js";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope, PendingEvent } from "../events/event.js";
import { isCommandDef, type CommandOutcome, type PendingCommand } from "../events/command.js";
import type { EventLog } from "../events/event-log.js";
import {
  CronTriggered,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  WorkflowFailed,
  WorkflowCancelled,
  WorkflowSucceeded,
} from "../system/stelis-events.js";
import { isHandlerEnd } from "../system/command-end.js";
import { UnknownRun, UnknownWorkflow } from "./errors.js";
import { stelisRuns } from "../system/stelis-runs.js";
import type { WarningHook } from "./run-board.js";
import {
  endsRun,
  handlerOrigin,
  isQueryHandler,
  workflowTriggers,
  workflowNameFromOrigin,
  workflowOrigin,
  registerWorkflows,
  type RegisteredWorkflow,
  type WorkflowRecord,
  type Execute,
  type ExecuteSpec,
  type GetState,
  type HandlerContext,
  type HandlerDef,
  type Lineage,
  type QueryHandlerDef,
  type StepCommand,
  type StepEnd,
  type StepExecution,
  type StepExit,
  type StepExecutor,
  type WorkflowContext,
  type WorkflowEmit,
  type WorkflowSend,
} from "./workflow.js";
import { reason } from "../../shared/reason.js";
import { WorkflowScheduler } from "./workflow-scheduler.js";
import { note } from "./run-log-recorder.js";

export type WorkflowStatus = "running" | "queued" | "done" | "failed" | "cancelled" | "abandoned";

export interface OrphanedOutcome {
  eventId: string;
  type: string;
  position: number;
  runId?: string;
}

export interface WorkflowInstance {
  workflowId: string;
  name: string;
  status: WorkflowStatus;
  currentStepRunId?: string;
  stepsCompleted: number;
  startedAtPosition: number;
  triggerEventId?: string;
  endedAtPosition?: number;
  error?: string;
  orphanedOutcomes: OrphanedOutcome[];
}

export interface WorkflowOutcome {
  workflowId: string;
  name: string;
  status: "succeeded" | "failed" | "cancelled" | "abandoned";
  reason?: string;
}

export const UNKNOWN_WORKFLOW_NAME = "unknown";

const SETTLED_COMMANDS_KEPT = 100;

const noop: WarningHook = () => {};

interface Live {
  controller: AbortController;
  appended: boolean;
  cancellationReason?: string;
}

type Settled = Pick<CommandOutcome, "status" | "reason" | "result">;

interface Job {
  trigger: Envelope;
  live: Live;
  lineage: Lineage;
  after: Promise<void>;
  call(trigger: Envelope): Promise<unknown>;
  result?(returned: unknown): Record<string, unknown> | undefined;
  succeeded(result: Record<string, unknown> | undefined): PendingEvent | undefined;
  failed(why: string): PendingEvent | undefined;
  stopped?(): Promise<void>;
  ended?(): void;
  cleanup(): void;
}

interface StepWatcher {
  endOn: StepEnd;
  matched?: Envelope;
  settling?: boolean;
}

export interface WorkflowRouterOptions {
  log: EventLog;
  workflows: WorkflowRecord;
  handlers?: readonly (HandlerDef | QueryHandlerDef)[];
  attachments?: HandlerContext["attachments"];
  executor: StepExecutor;
  warn?: WarningHook;
  recordOutput?(runId: string, chunk: string): void;
  /** How handlers and workflows read state; by default a read of `log`. */
  getState?: GetState;
  runs?: {
    succeed(runId: string, data: Record<string, unknown>): Promise<unknown>;
    fail(runId: string, data: Record<string, unknown>): Promise<unknown>;
  };
}

/**
 * Spawns an instance per trigger event and runs its handler to completion.
 *
 * Nothing here throws at its caller: a handler that rejects fails its instance
 * and the process stays up.
 */
export class WorkflowRouter {
  readonly #log: EventLog;
  readonly #attachments: HandlerContext["attachments"];
  readonly #runs: HandlerContext["runs"];
  readonly #workflows: readonly RegisteredWorkflow[];
  readonly #scheduler: WorkflowScheduler;
  readonly #scheduled = new Map<string, RegisteredWorkflow>();
  readonly #executor: StepExecutor;
  readonly #warn: WarningHook;
  readonly #recordOutput: WorkflowRouterOptions["recordOutput"];
  readonly #byTrigger = new Map<string, RegisteredWorkflow[]>();
  readonly #handlers = new Map<string, HandlerDef[]>();
  readonly #commandHandlers = new Set<string>();
  readonly #runOutcomeTypes = new Set<string>();
  readonly #instances = new Map<string, WorkflowInstance>();
  readonly #live = new Map<string, Live>();
  readonly #handling = new Set<AbortController>();
  readonly #queues = new Map<string, Promise<void>>();
  readonly #liveBySlot = new Map<string, Set<Live>>();
  readonly #pending = new Map<
    string,
    { def: RegisteredWorkflow; trigger: Envelope; record: WorkflowInstance }[]
  >();
  readonly #running = new Set<Promise<void>>();
  readonly #watchers = new Map<string, StepWatcher>();
  readonly #settled = new Map<string, Settled>();
  readonly #waiters = new Map<string, Set<(settled: Settled | undefined) => void>>();
  readonly #spawnWaiters = new Map<string, Set<(instance: WorkflowInstance | undefined) => void>>();
  readonly #outcomeWaiters = new Map<string, Set<(outcome: WorkflowOutcome | undefined) => void>>();
  #position = 0;
  #controller: AbortController | undefined;
  #following: Promise<void> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(options: WorkflowRouterOptions) {
    this.#log = options.log;
    this.#getState = options.getState ?? createLogGetState(options.log);
    this.#attachments = options.attachments;
    this.#runs = completion(options.runs);
    this.#executor = options.executor;
    this.#warn = options.warn ?? noop;
    this.#recordOutput = options.recordOutput;

    this.#workflows = registerWorkflows(options.workflows);
    this.#scheduler = new WorkflowScheduler(this.#log, this.#workflows, this.#warn);
    this.#indexWorkflows(this.#workflows);
    this.#indexHandlers(options.handlers ?? []);

    for (const run of Object.values(stelisRuns)) {
      this.#runOutcomeTypes.add(run.onSuccess.name);
      this.#runOutcomeTypes.add(run.onFail.name);
    }
  }

  #indexWorkflows(workflows: readonly RegisteredWorkflow[]): void {
    for (const def of workflows) {
      for (const trigger of workflowTriggers(def)) {
        if (trigger.kind === "cron") this.#scheduled.set(def.name, def);
        else appendTo(this.#byTrigger, trigger.name, def);
      }
    }
  }

  #indexHandlers(handlers: readonly (HandlerDef | QueryHandlerDef)[]): void {
    for (const def of handlers) {
      if (isQueryHandler(def)) continue;
      if (def.trigger.kind === "command") {
        if (this.#commandHandlers.has(def.trigger.name)) {
          throw new Error(`Command "${def.trigger.name}" has two handlers.`);
        }
        this.#commandHandlers.add(def.trigger.name);
      }
      appendTo(this.#handlers, def.trigger.name, def);
    }
  }

  /**
   * Replays history, then follows the live tail. In-flight workflows are
   * deliberately not recovered: a handler's continuation is not in the log, so
   * every workflow id in history is recorded `abandoned` and a human re-triggers.
   */
  async start(signal?: AbortSignal): Promise<void> {
    if (this.#stopping) await this.#stopping;
    if (this.#controller) {
      throw new Error("WorkflowRouter is already started.");
    }
    const controller = new AbortController();
    this.#stopping = undefined;
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    for await (const event of this.#log.read({ kinds: ["event", "command"] })) {
      this.#abandon(event);
    }

    this.#following = this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`WorkflowRouter live tail stopped: ${reason(err)}`);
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
      if (signal.aborted) break;
      this.#route(event);
    }
  }

  stop(): Promise<void> {
    if (this.#stopping) return this.#stopping;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#pending.clear();
    for (const { controller } of this.#live.values()) {
      controller.abort();
    }
    for (const controller of this.#handling) {
      controller.abort();
    }
    for (const map of [this.#waiters, this.#spawnWaiters, this.#outcomeWaiters]) {
      for (const waiters of map.values()) {
        for (const waiter of waiters) waiter(undefined);
      }
      map.clear();
    }
    this.#stopping = (async () => {
      await this.#scheduler.drain();
      await this.#following;
      await Promise.allSettled([...this.#running]);
    })();
    return this.#stopping;
  }

  /**
   * The instance a trigger event spawned or queued, once the router has seen the
   * event; `undefined` when the trigger was turned away or `signal` fires first. The event must already be in
   * the log.
   */
  instanceFor(triggerEventId: string, signal: AbortSignal): Promise<WorkflowInstance | undefined> {
    const known = [...this.#instances.values()].find(
      (instance) => instance.triggerEventId === triggerEventId,
    );
    if (known !== undefined) return Promise.resolve(copyOf(known));
    if (this.#settled.has(triggerEventId)) return Promise.resolve(undefined);
    return awaitKeyed(this.#spawnWaiters, triggerEventId, signal);
  }

  /**
   * How the instance ended, once it has; `undefined` when `signal` fires first.
   * Throws {@link UnknownWorkflow} for an id the router has never seen.
   */
  async awaitInstance(
    workflowId: string,
    signal: AbortSignal,
  ): Promise<WorkflowOutcome | undefined> {
    const known = this.#instances.get(workflowId);
    if (known === undefined) throw new UnknownWorkflow(workflowId);
    const now = outcomeOf(known);
    if (now !== undefined) return now;
    return awaitKeyed(this.#outcomeWaiters, workflowId, signal);
  }

  has(workflowId: string): boolean {
    return this.#instances.has(workflowId);
  }

  isLive(workflowId: string): boolean {
    return this.#live.has(workflowId);
  }

  handles(command: string): boolean {
    return this.#commandHandlers.has(command) || this.#byTrigger.has(command);
  }

  /**
   * Resolves once the command's handler has returned or thrown, with what it
   * appended; `pending` when `signal` fires first. The command must already be
   * in the log.
   */
  async awaitCommand(command: Envelope, signal: AbortSignal): Promise<CommandOutcome> {
    const settled =
      this.#settled.get(command.id) ?? (await awaitKeyed(this.#waiters, command.id, signal));
    if (settled === undefined) return { command, status: "pending", caused: [] };
    return {
      command,
      ...settled,
      caused: settled.status === "rejected" ? [] : await this.#causedBy(command),
    };
  }

  definitions() {
    return this.#workflows.map((def) => ({
      name: def.name,
      triggers: workflowTriggers(def).map((trigger) =>
        trigger.kind === "cron"
          ? {
              kind: "cron" as const,
              expression: trigger.expression,
              nextAt: this.#scheduler.nextAt(def.name, trigger.expression),
            }
          : { kind: trigger.kind, name: trigger.name },
      ),
      concurrency: {
        limit: Number.isFinite(def.concurrency?.limit ?? 1) ? (def.concurrency?.limit ?? 1) : null,
        onOverlap: def.concurrency?.onOverlap ?? "queue",
      },
    }));
  }

  snapshot(): WorkflowInstance[] {
    return [...this.#instances.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map(copyOf);
  }

  async #causedBy(command: Envelope): Promise<Envelope[]> {
    const caused: Envelope[] = [];
    for await (const event of this.#log.read({ fromPosition: command.position })) {
      if (event.causationId === command.id && !isHandlerEnd(event)) caused.push(event);
    }
    return caused;
  }

  #settle(trigger: Envelope, settled: Settled): void {
    if (trigger.kind !== "command") return;
    this.#settled.set(trigger.id, settled);
    if (this.#settled.size > SETTLED_COMMANDS_KEPT) {
      const [oldest] = this.#settled.keys();
      this.#settled.delete(oldest!);
    }
    for (const waiter of this.#waiters.get(trigger.id) ?? []) waiter(settled);
  }

  #abandon(event: Envelope): void {
    this.#position = Math.max(this.#position, event.position);
    const workflowId = event.workflowId;
    if (workflowId === undefined) return;

    let known = this.#instances.get(workflowId);
    if (known === undefined) {
      known = {
        workflowId,
        name: workflowNameFromOrigin(event.origin) ?? UNKNOWN_WORKFLOW_NAME,
        status: "abandoned",
        stepsCompleted: 0,
        startedAtPosition: event.position,
        triggerEventId: event.causationId,
        orphanedOutcomes: [],
      };
      this.#instances.set(workflowId, known);
    } else if (known.name === UNKNOWN_WORKFLOW_NAME) {
      known.name = workflowNameFromOrigin(event.origin) ?? known.name;
    }
    if (WorkflowSucceeded.is(event)) {
      known.status = "done";
      known.endedAtPosition = event.position;
    } else if (WorkflowFailed.is(event) || WorkflowCancelled.is(event)) {
      known.status = WorkflowCancelled.is(event) ? "cancelled" : "failed";
      known.endedAtPosition = event.position;
      known.error = event.payload.reason;
    }
  }

  #route(event: Envelope): void {
    if (!this.#controller || this.#controller.signal.aborted) return;
    if (event.position <= this.#position) return;
    this.#position = event.position;

    try {
      const workflowId = event.workflowId;
      if (workflowId !== undefined && !this.#live.has(workflowId)) {
        this.#recordOrphaned(workflowId, event);
      }
      const triggered = this.#byTrigger.get(event.type) ?? [];
      for (const def of triggered) {
        if (this.#accepts(def, event)) this.#trigger(def, event);
      }
      if (CronTriggered.is(event)) {
        const def = this.#scheduled.get(event.payload.workflow);
        if (
          def &&
          !triggered.includes(def) &&
          workflowTriggers(def).some(
            (trigger) => trigger.kind === "cron" && trigger.expression === event.payload.expression,
          ) &&
          this.#accepts(def, event)
        ) {
          this.#trigger(def, event);
        }
      }
      for (const handler of this.#handlers.get(event.type) ?? []) {
        this.#handle(handler, event);
      }
      this.#watch(event);
    } catch (err) {
      this.#warn(`WorkflowRouter failed to route "${event.type}": ${reason(err)}`);
    }
  }

  #accepts(def: RegisteredWorkflow, event: Envelope): boolean {
    if (def.where === undefined) return true;
    try {
      return def.where(event);
    } catch (err) {
      this.#warn(
        `Workflow "${def.name}" could not judge "${event.type}" as a trigger: ${reason(err)}`,
      );
      return false;
    }
  }

  #watch(event: Envelope): void {
    if (RunStarted.is(event)) {
      const watcher = this.#watchers.get(event.payload.runId);
      if (watcher?.matched !== undefined) this.#settleStep(event.payload.runId, watcher);
    }
    for (const [runId, watcher] of this.#watchers) {
      if (watcher.matched !== undefined) continue;
      let accepted = false;
      try {
        accepted = watcher.endOn(event, { runId });
      } catch (err) {
        this.#warn(`Step ${runId} could not judge "${event.type}" as its end: ${reason(err)}`);
      }
      if (!accepted) continue;
      watcher.matched = event;
      this.#settleStep(runId, watcher);
    }
  }

  #settleStep(runId: string, watcher: StepWatcher): void {
    const { matched } = watcher;
    if (matched === undefined || watcher.settling) return;
    watcher.settling = true;
    void this.#runs.succeed(runId, { event: matched.type, eventId: matched.id }).catch((err) => {
      watcher.settling = false;
      if (err instanceof UnknownRun) return;
      this.#warn(`Step ${runId} matched "${matched.type}" but was not completed: ${reason(err)}`);
    });
  }

  #trigger(def: RegisteredWorkflow, trigger: Envelope): void {
    let slot: string;
    try {
      slot = slotOf(def, trigger);
    } catch (err) {
      this.#drop(def, trigger, `Could not compute the concurrency key: ${reason(err)}`);
      return;
    }
    if (this.#atCapacity(def, slot)) {
      const policy = def.concurrency?.onOverlap ?? "queue";
      if (policy === "ignore") {
        this.#drop(def, trigger, "Ignored because the concurrency limit was reached.");
        return;
      }
      if (policy === "restart") {
        for (const pending of this.#pending.get(slot) ?? []) {
          pending.record.status = "cancelled";
          pending.record.error = "Superseded by a newer trigger.";
          pending.record.endedAtPosition = this.#position;
          this.#ended(pending.record);
          this.#drop(def, pending.trigger, pending.record.error);
        }
        this.#pending.delete(slot);
        for (const live of this.#liveBySlot.get(slot) ?? []) {
          live.cancellationReason = "Restarted by a newer trigger.";
          live.controller.abort();
        }
      }
      this.#enqueue(def, trigger, slot);
      return;
    }
    this.#spawn(def, trigger, slot);
  }

  #enqueue(def: RegisteredWorkflow, trigger: Envelope, slot: string): void {
    const record = this.#newRecord(def, trigger, "queued");
    const queue = this.#pending.get(slot) ?? [];
    queue.push({ def, trigger, record });
    this.#pending.set(slot, queue);
  }

  #spawn(
    def: RegisteredWorkflow,
    trigger: Envelope,
    slot: string,
    queued?: WorkflowInstance,
  ): void {
    const instance = queued ?? this.#newRecord(def, trigger, "running");
    instance.status = "running";

    const live: Live = { controller: new AbortController(), appended: false };
    this.#live.set(instance.workflowId, live);
    const running = this.#liveBySlot.get(slot) ?? new Set();
    running.add(live);
    this.#liveBySlot.set(slot, running);
    const ctx = this.#context(def, instance, trigger, live);

    void this.#run({
      trigger,
      live,
      lineage: this.#lineage(workflowOrigin(def.name), trigger, instance.workflowId),
      after: Promise.resolve(),
      call: (resolved) => def.handler(resolved, ctx),
      result: (returned) => {
        if (def.result === undefined || returned === undefined) return undefined;
        const parsed = def.result.safeParse(returned);
        if (!parsed.success) {
          throw new Error(
            `Workflow "${def.name}" returned no valid result: ${z.prettifyError(parsed.error)}`,
          );
        }
        return parsed.data;
      },
      succeeded: (result) => {
        this.#finish(instance);
        return WorkflowSucceeded.create({
          workflowId: instance.workflowId,
          name: def.name,
          ...(result ? { result } : {}),
        });
      },
      failed: (why) => {
        this.#fail(instance, why);
        return WorkflowFailed.create({
          workflowId: instance.workflowId,
          name: def.name,
          reason: why,
        });
      },
      stopped: () => this.#stopped(instance, trigger, live),
      ended: () => this.#ended(instance),
      cleanup: () => {
        this.#live.delete(instance.workflowId);
        running.delete(live);
        if (running.size === 0) this.#liveBySlot.delete(slot);
        this.#dequeue(def, slot);
      },
    });
  }

  async #stopped(record: WorkflowInstance, trigger: Envelope, live: Live): Promise<void> {
    if (live.cancellationReason !== undefined) {
      await this.#cancel(record, trigger, live.cancellationReason, live);
      return;
    }
    record.status = "abandoned";
    this.#ended(record);
  }

  #atCapacity(def: RegisteredWorkflow, slot: string): boolean {
    return (this.#liveBySlot.get(slot)?.size ?? 0) >= (def.concurrency?.limit ?? 1);
  }

  #newRecord(def: RegisteredWorkflow, trigger: Envelope, status: WorkflowStatus): WorkflowInstance {
    const record: WorkflowInstance = {
      workflowId: uuidv7(),
      name: def.name,
      status,
      stepsCompleted: 0,
      startedAtPosition: trigger.position,
      triggerEventId: trigger.id,
      orphanedOutcomes: [],
    };
    this.#instances.set(record.workflowId, record);
    this.#spawned(record);
    return record;
  }

  #drop(def: RegisteredWorkflow, trigger: Envelope, why: string): void {
    for (const waiter of this.#spawnWaiters.get(trigger.id) ?? []) waiter(undefined);
    if (trigger.kind !== "command") return;
    const refusal = this.#reject(workflowOrigin(def.name), trigger, why)
      .then(() => this.#settle(trigger, { status: "rejected", reason: why }))
      .finally(() => this.#running.delete(refusal));
    this.#running.add(refusal);
  }

  async #cancel(
    record: WorkflowInstance,
    trigger: Envelope,
    why: string,
    live: Live,
  ): Promise<void> {
    record.status = "cancelled";
    record.currentStepRunId = undefined;
    record.error = why;
    record.endedAtPosition = this.#position;
    await this.#recordEnd(
      WorkflowCancelled.create({
        workflowId: record.workflowId,
        name: record.name,
        reason: why,
      }),
      this.#lineage(workflowOrigin(record.name), trigger, record.workflowId),
    );
    await this.#conclude(workflowOrigin(record.name), trigger, live, why);
    this.#ended(record);
  }

  #dequeue(def: RegisteredWorkflow, slot: string): void {
    if (this.#controller === undefined) return;
    if (this.#atCapacity(def, slot)) return;
    const queue = this.#pending.get(slot);
    const next = queue?.shift();
    if (queue?.length === 0) this.#pending.delete(slot);
    if (next === undefined) return;
    this.#spawn(next.def, next.trigger, slot, next.record);
  }

  #handle(def: HandlerDef, trigger: Envelope): void {
    const live: Live = { controller: new AbortController(), appended: false };
    this.#handling.add(live.controller);
    const lineage = this.#lineage(handlerOrigin(def.trigger.name), trigger);
    const end = { commandId: trigger.id, command: trigger.type };
    const answers = trigger.kind === "command";

    const run = this.#run({
      trigger,
      live,
      lineage,
      after: this.#queues.get(trigger.type) ?? Promise.resolve(),
      call: (resolved) => {
        const log = this.#logger(
          uuidv7(),
          `handler for ${trigger.kind} ${trigger.type} (${trigger.id})`,
        );
        return def.handler(resolved, this.#base(lineage, live, log));
      },
      result: (returned) => {
        const result = isJsonObject(returned) ? returned : undefined;
        const parsed = isCommandDef(def.trigger)
          ? def.trigger.result?.safeParse(result)
          : undefined;
        if (parsed !== undefined && !parsed.success) {
          throw new Error(
            `Handler for "${def.trigger.name}" returned no valid result: ${z.prettifyError(parsed.error)}`,
          );
        }
        return result;
      },
      succeeded: (result) =>
        answers ? CommandHandled.create({ ...end, ...(result ? { result } : {}) }) : undefined,
      failed: (why) => {
        this.#warn(`Handler for "${def.trigger.name}" failed: ${why}`);
        return answers && live.appended ? CommandFailed.create({ ...end, reason: why }) : undefined;
      },
      cleanup: () => {
        this.#handling.delete(live.controller);
        if (this.#queues.get(trigger.type) === run) this.#queues.delete(trigger.type);
      },
    });
    this.#queues.set(trigger.type, run);
  }

  #run(job: Job): Promise<void> {
    const { trigger, live } = job;
    const { signal } = live.controller;
    const run: Promise<void> = job.after
      .then(() =>
        this.#withSecrets(trigger, (resolved) => {
          signal.throwIfAborted();
          return job.call(resolved);
        }),
      )
      .then((returned) => job.result?.(returned))
      .then(
        async (result) => {
          if (signal.aborted) return job.stopped?.();
          await this.#recordEnd(job.succeeded(result), job.lineage);
          this.#settle(trigger, { status: "done", ...(result ? { result } : {}) });
          job.ended?.();
        },
        async (err: unknown) => {
          if (signal.aborted) return job.stopped?.();
          const why = reason(err);
          await this.#recordEnd(job.failed(why), job.lineage);
          await this.#conclude(job.lineage.origin, trigger, live, why);
          job.ended?.();
        },
      )
      .finally(() => {
        this.#running.delete(run);
        job.cleanup();
      });
    this.#running.add(run);
    return run;
  }

  #withSecrets<R>(trigger: Envelope, run: (trigger: Envelope) => Promise<R>): Promise<R> {
    const resolved = this.#log.resolveSecrets(trigger);
    return resolved instanceof Promise ? resolved.then(run) : run(resolved);
  }

  async #conclude(origin: string, trigger: Envelope, live: Live, why: string): Promise<void> {
    if (trigger.kind !== "command") return;
    if (live.appended) {
      this.#settle(trigger, { status: "failed", reason: why });
    } else {
      await this.#reject(origin, trigger, why);
      this.#settle(trigger, { status: "rejected", reason: why });
    }
  }

  #base(metadata: Lineage, live: Live, log: HandlerContext["log"]): HandlerContext {
    return {
      attachments: this.#attachments,
      getState: this.#getState,
      emit: this.#emitter(metadata, live),
      log,
      runs: this.#runs,
      send: (async (command: PendingCommand, options?: { await?: boolean }) => {
        live.controller.signal.throwIfAborted();
        const [envelope] = await this.#log.append(command, metadata);
        live.appended = true;
        if (!options?.await) return envelope!;
        if (!this.handles(command.type))
          return { command: envelope!, status: "pending", caused: [] };
        const outcome = await this.awaitCommand(envelope!, live.controller.signal);
        const memo: SecretMemo = new Map();
        const caused = await Promise.all(
          outcome.caused.map((e) => this.#log.resolveSecrets(e, memo)),
        );
        return { ...outcome, caused };
      }) as WorkflowSend,
      signal: live.controller.signal,
    };
  }

  #logger(key: string, source: string): HandlerContext["log"] {
    const record = this.#recordOutput;
    if (record === undefined) return () => {};
    let started = false;
    return (...values) => {
      if (!started) record(key, note(source));
      started = true;
      record(key, `${values.map(logText).join(" ")}\n`);
    };
  }

  #lineage(origin: string, trigger: Envelope, workflowId?: string): Lineage {
    return {
      origin,
      workflowId,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
    };
  }

  #emitter(metadata: Lineage, live: Live): WorkflowEmit {
    return async (pending) => {
      live.appended = true;
      const [envelope] = await this.#log.append(pending, metadata);
      return envelope!;
    };
  }

  readonly #getState: GetState;

  #context(
    def: RegisteredWorkflow,
    record: WorkflowInstance,
    trigger: Envelope,
    live: Live,
  ): WorkflowContext {
    const { signal } = live.controller;
    const metadata = this.#lineage(workflowOrigin(def.name), trigger, record.workflowId);
    const execute = (async (spec: ExecuteSpec<z.ZodRawShape | undefined>) => {
      if (signal.aborted) {
        throw new Error(`Workflow "${def.name}" instance ${record.workflowId} is stopped.`);
      }
      if (spec.endOn !== undefined && spec.result !== undefined) {
        throw new TypeError(
          `Workflow "${def.name}" step cannot both report a result and end on an entry.`,
        );
      }
      live.appended = true;
      let watched: string | undefined;
      const endOn =
        spec.endOn === undefined || typeof spec.endOn === "function"
          ? spec.endOn
          : endsRun(spec.endOn);
      const command: StepCommand =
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
            workflowId: record.workflowId,
            workflow: def.name,
            command,
            tags: spec.tags,
            cwd: spec.cwd,
            result: spec.result === undefined ? undefined : z.object(spec.result),
            reopen: spec.reopen,
            endOn,
            lineage: metadata,
          },
          {
            signal,
            onStarted: (runId) => {
              record.currentStepRunId = runId;
            },
          },
        );
        record.currentStepRunId = undefined;
        record.stepsCompleted += 1;
        const { status, data } = execution.outcome;
        if (endOn === undefined)
          return spec.result === undefined ? stepExit(execution) : { ...data, status };
        if (status !== "succeeded") return { ...data, status };
        return {
          status,
          entry: watched === undefined ? undefined : this.#watchers.get(watched)?.matched,
        };
      } finally {
        if (watched !== undefined) this.#watchers.delete(watched);
      }
    }) as Execute;

    const log = this.#logger(record.workflowId, `workflow "${def.name}" (${record.workflowId})`);
    return { ...this.#base(metadata, live, log), execute, workflowId: record.workflowId };
  }

  async #reject(origin: string, trigger: Envelope, why: string): Promise<void> {
    try {
      await this.#log.append(
        CommandRejected.create({ commandId: trigger.id, command: trigger.type, reason: why }),
        { origin, causationId: trigger.id, correlationId: trigger.correlationId },
      );
    } catch (err) {
      this.#warn(`"${origin}" could not record a rejected command: ${reason(err)}`);
    }
  }

  #finish(record: WorkflowInstance): void {
    record.status = "done";
    record.currentStepRunId = undefined;
    record.endedAtPosition = this.#position;
  }

  async #recordEnd(pending: PendingEvent | undefined, lineage: Lineage): Promise<void> {
    if (pending === undefined) return;
    try {
      await this.#log.append(pending, lineage);
    } catch (err) {
      this.#warn(`"${lineage.origin}" could not record its end: ${reason(err)}`);
    }
  }

  #spawned(record: WorkflowInstance): void {
    if (record.triggerEventId === undefined) return;
    for (const waiter of this.#spawnWaiters.get(record.triggerEventId) ?? [])
      waiter(copyOf(record));
  }

  #ended(record: WorkflowInstance): void {
    const outcome = outcomeOf(record);
    if (outcome === undefined) return;
    for (const waiter of this.#outcomeWaiters.get(record.workflowId) ?? []) waiter(outcome);
  }

  #fail(record: WorkflowInstance, why: string): void {
    record.status = "failed";
    record.currentStepRunId = undefined;
    record.endedAtPosition = this.#position;
    record.error = why;
    this.#warn(`Workflow "${record.name}" instance ${record.workflowId} failed: ${why}`);
  }

  #recordOrphaned(workflowId: string, event: Envelope): void {
    if (!this.#runOutcomeTypes.has(event.type)) return;
    let record = this.#instances.get(workflowId);
    if (record === undefined) {
      record = {
        workflowId,
        name: workflowNameFromOrigin(event.origin) ?? UNKNOWN_WORKFLOW_NAME,
        status: "abandoned",
        stepsCompleted: 0,
        startedAtPosition: event.position,
        orphanedOutcomes: [],
      };
      this.#instances.set(workflowId, record);
    }
    record.orphanedOutcomes.push({
      eventId: event.id,
      type: event.type,
      position: event.position,
      runId: event.runId,
    });
  }
}

function slotOf(def: RegisteredWorkflow, trigger: Envelope): string {
  const key = def.concurrency?.key;
  return key === undefined ? def.name : `${def.name}\u0000${String(key(trigger))}`;
}

function appendTo<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function copyOf(instance: WorkflowInstance): WorkflowInstance {
  return { ...instance, orphanedOutcomes: [...instance.orphanedOutcomes] };
}

function outcomeOf(record: WorkflowInstance): WorkflowOutcome | undefined {
  const base = { workflowId: record.workflowId, name: record.name };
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
      if (set.size === 0) waiters.delete(key);
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => waiter(undefined);
    set.add(waiter);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function logText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function completion(runs: WorkflowRouterOptions["runs"]): HandlerContext["runs"] {
  const report =
    (kind: "succeed" | "fail") =>
    async (runId: string, data: Record<string, unknown> = {}): Promise<void> => {
      if (runs === undefined) throw new Error("This app cannot complete runs from a handler.");
      await runs[kind](runId, data);
    };
  return { succeed: report("succeed"), fail: report("fail") };
}

function stepExit({ runId, outcome, output = "" }: StepExecution): StepExit {
  const { exitCode } = outcome.data;
  if (typeof exitCode === "number") return { runId, exitCode, output };
  return { runId, exitCode: outcome.status === "succeeded" ? 0 : 1, output };
}
