import { createLogFold } from "../event-store/fold.js";
import type { SecretMemo } from "../event-store/secret-ref.js";
// Where workflows and handlers actually run: any number of handlers per event
// but exactly one per command, a workflow's awaited steps handed to the
// executor, and the in-memory instance registry the dashboard reads. Every
// instance id in the log is stamped on the envelope's `workflowId` field.

import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, PendingCommand } from "../event-store/command.js";
import type { EventLog } from "../event-store/event-log.js";
import {
  CronTriggered,
  CommandRejected,
  WorkflowFailed,
  WorkflowCancelled,
  WorkflowSucceeded,
} from "../stelisEvents.js";
import { UnknownWorkflow } from "./errors.js";
import { stelisTasks } from "../stelisTasks.js";
import { bindTasks } from "./runtime.js";
import type { WarningHook } from "./task-board.js";
import type { DispatchMetadata, TaskDef } from "./task.js";
import {
  handlerOrigin,
  workflowTriggers,
  workflowNameFromOrigin,
  workflowOrigin,
  WorkflowStepFailure,
  type Execute,
  type ExecuteSpec,
  type Fold,
  type HandlerContext,
  type HandlerDef,
  type StepExecutor,
  type WorkflowContext,
  type WorkflowDef,
  type WorkflowEmit,
  type WorkflowSend,
} from "./workflow.js";
import { reason } from "../client/http.js";
import { WorkflowScheduler } from "./workflow-scheduler.js";

export type WorkflowStatus = "running" | "queued" | "done" | "failed" | "cancelled" | "abandoned";

// An outcome that landed with no live instance to receive it. The work is
// kept; a human re-triggers.
export interface OrphanedOutcome {
  eventId: string;
  type: string;
  position: number;
  taskId?: string;
}

// The in-memory record of one instance. The handler's position between steps
// lives only on the JS heap, so a restart abandons whatever was awaiting.
export interface WorkflowInstance {
  workflowId: string;
  name: string;
  status: WorkflowStatus;
  // The step in flight, while one is.
  currentStepTaskId?: string;
  stepsCompleted: number;
  startedAtPosition: number;
  triggerEventId?: string;
  endedAtPosition?: number;
  // For the dashboard; the step's own outcome event is the durable fact.
  error?: string;
  // The handler's return value when it was a JSON object.
  result?: Record<string, unknown>;
  orphanedOutcomes: OrphanedOutcome[];
}

// How an instance ended, as `awaitInstance` reports it: from memory while the
// instance is known here, from `stelis.WorkflowSucceeded`/`WorkflowFailed`
// after a restart.
export interface WorkflowOutcome {
  workflowId: string;
  name: string;
  status: "succeeded" | "failed" | "cancelled" | "abandoned";
  result?: Record<string, unknown>;
  reason?: string;
}

// A replay only learns a name from a `workflow:<name>` origin in the log.
export const UNKNOWN_WORKFLOW_NAME = "unknown";

// How many settled commands are kept for an `awaitCommand` that arrives after
// the handler already returned.
const SETTLED_KEPT = 100;

const noop: WarningHook = () => {};

interface Live {
  controller: AbortController;
  appended: boolean;
  cancellationReason?: string;
}

type Settled = Pick<CommandOutcome, "status" | "reason" | "result">;

export interface WorkflowRouterOptions {
  log: EventLog;
  workflows: readonly WorkflowDef[];
  handlers?: readonly HandlerDef[];
  attachments?: HandlerContext["attachments"];
  // The PTY host under `stelis start`; tests script outcomes instead.
  executor: StepExecutor;
  // `config.tasks`: the registry each handler's `tasks` is bound from.
  tasks?: Record<string, TaskDef>;
  warn?: WarningHook;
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
  readonly #workflows: readonly WorkflowDef[];
  readonly #scheduler: WorkflowScheduler;
  readonly #scheduled = new Map<string, WorkflowDef>();
  readonly #executor: StepExecutor;
  readonly #tasks: Record<string, TaskDef>;
  readonly #warn: WarningHook;
  readonly #byTrigger = new Map<string, WorkflowDef[]>();
  readonly #handlers = new Map<string, HandlerDef[]>();
  // Command names claimed by a handler, to keep the one-per-command rule; an
  // event's name may be shared by any number of handlers.
  readonly #commandHandlers = new Set<string>();
  // Which of an instance's events count as an orphan once its handler is gone.
  readonly #outcomeTypes = new Set<string>();
  readonly #instances = new Map<string, WorkflowInstance>();
  readonly #live = new Map<string, Live>();
  readonly #handling = new Set<AbortController>();
  // Handler runs for one command are chained, so a fold sees the emit before it.
  readonly #queues = new Map<string, Promise<void>>();
  // Instances running per workflow name, to weigh against its `concurrency.limit`.
  readonly #liveByName = new Map<string, Set<Live>>();
  // Triggers held past `concurrency.limit`, in arrival order, per workflow name.
  readonly #pending = new Map<
    string,
    { def: WorkflowDef; trigger: Envelope; record: WorkflowInstance }[]
  >();
  readonly #running = new Set<Promise<void>>();
  readonly #settled = new Map<string, Settled>();
  readonly #waiters = new Map<string, Set<(settled: Settled | undefined) => void>>();
  // Callers of `instanceFor`, keyed by the trigger event they wait on.
  readonly #spawnWaiters = new Map<string, Set<(instance: WorkflowInstance | undefined) => void>>();
  // Callers of `awaitInstance`, keyed by workflow id.
  readonly #outcomeWaiters = new Map<string, Set<(outcome: WorkflowOutcome | undefined) => void>>();
  #position = 0;
  #controller: AbortController | undefined;
  #following: Promise<void> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(options: WorkflowRouterOptions) {
    this.#log = options.log;
    this.#fold = createLogFold(options.log);
    this.#attachments = options.attachments;
    this.#executor = options.executor;
    this.#tasks = options.tasks ?? {};
    this.#warn = options.warn ?? noop;

    this.#workflows = options.workflows;
    this.#scheduler = new WorkflowScheduler(this.#log, options.workflows, this.#warn);
    const names = new Set<string>();
    for (const def of options.workflows) {
      if (names.has(def.name)) {
        throw new Error(`Duplicate workflow name: "${def.name}".`);
      }
      names.add(def.name);
      for (const trigger of workflowTriggers(def)) {
        if (trigger.kind === "cron") {
          this.#scheduled.set(def.name, def);
          continue;
        }
        const forTrigger = this.#byTrigger.get(trigger.name);
        if (forTrigger === undefined) this.#byTrigger.set(trigger.name, [def]);
        else forTrigger.push(def);
      }
    }
    for (const def of options.handlers ?? []) {
      if (def.trigger.kind === "command") {
        if (this.#commandHandlers.has(def.trigger.name)) {
          throw new Error(`Command "${def.trigger.name}" has two handlers.`);
        }
        this.#commandHandlers.add(def.trigger.name);
      }
      const forTrigger = this.#handlers.get(def.trigger.name);
      if (forTrigger === undefined) {
        this.#handlers.set(def.trigger.name, [def]);
      } else {
        forTrigger.push(def);
      }
    }

    for (const task of [...Object.values(this.#tasks), ...Object.values(stelisTasks)]) {
      this.#outcomeTypes.add(task.onSuccess.name);
      this.#outcomeTypes.add(task.onFail.name);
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

  // Stops routing, aborts active workflows and handlers, and awaits their cleanup.
  // Queued triggers are dropped.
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

  // An outcome addressed to an instance that is not live is orphaned.
  isLive(workflowId: string): boolean {
    return this.#live.has(workflowId);
  }

  // Whether a command sent here settles: a workflow or handler takes it.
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

  // In spawn order, as copies: a reader cannot mutate the registry.
  snapshot(): WorkflowInstance[] {
    return [...this.#instances.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map(copyOf);
  }

  async #causedBy(command: Envelope): Promise<Envelope[]> {
    const caused: Envelope[] = [];
    for await (const event of this.#log.read({ fromPosition: command.position })) {
      if (event.causationId === command.id) caused.push(event);
    }
    return caused;
  }

  #settle(trigger: Envelope, settled: Settled): void {
    if (trigger.kind !== "command") return;
    this.#settled.set(trigger.id, settled);
    if (this.#settled.size > SETTLED_KEPT) {
      const [oldest] = this.#settled.keys();
      this.#settled.delete(oldest!);
    }
    for (const waiter of this.#waiters.get(trigger.id) ?? []) waiter(settled);
  }

  // Records the instance a historical id belonged to as abandoned.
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
    // The durable end of an instance outlives its memory, so a replay knows how
    // it went.
    if (WorkflowSucceeded.is(event)) {
      known.status = "done";
      known.endedAtPosition = event.position;
      known.result = event.payload.result;
    } else if (WorkflowFailed.is(event) || WorkflowCancelled.is(event)) {
      known.status = WorkflowCancelled.is(event) ? "cancelled" : "failed";
      known.endedAtPosition = event.position;
      known.error = event.payload.reason;
    }
  }

  // A live instance gets its outcomes through the executor's wait, not the bus,
  // so routing only orphans what no handler is left to receive, then spawns.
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
        this.#trigger(def, event);
      }
      if (CronTriggered.is(event)) {
        const def = this.#scheduled.get(event.payload.workflow);
        if (
          def &&
          !triggered.includes(def) &&
          workflowTriggers(def).some(
            (trigger) => trigger.kind === "cron" && trigger.expression === event.payload.expression,
          )
        ) {
          this.#trigger(def, event);
        }
      }
      for (const handler of this.#handlers.get(event.type) ?? []) {
        this.#handle(handler, event);
      }
    } catch (err) {
      this.#warn(`WorkflowRouter failed to route "${event.type}": ${reason(err)}`);
    }
  }

  // At capacity, apply the workflow's overlap policy before admitting another instance.
  #trigger(def: WorkflowDef, trigger: Envelope): void {
    if (this.#atCapacity(def)) {
      const policy = def.concurrency?.onOverlap ?? "queue";
      if (policy === "ignore") {
        this.#drop(def, trigger, "Ignored because the concurrency limit was reached.");
        return;
      }
      if (policy === "restart") {
        for (const pending of this.#pending.get(def.name) ?? []) {
          pending.record.status = "cancelled";
          pending.record.error = "Superseded by a newer trigger.";
          pending.record.endedAtPosition = this.#position;
          this.#ended(pending.record);
          this.#drop(def, pending.trigger, pending.record.error);
        }
        this.#pending.delete(def.name);
        for (const live of this.#liveByName.get(def.name) ?? []) {
          live.cancellationReason = "Restarted by a newer trigger.";
          live.controller.abort();
        }
      }
      this.#enqueue(def, trigger);
      return;
    }
    this.#spawn(def, trigger);
  }

  // Recorded from the trigger, not the spawn: a queued instance has an id and a
  // position before its handler ever runs.
  #enqueue(def: WorkflowDef, trigger: Envelope): void {
    const record = this.#newRecord(def, trigger, "queued");
    const queue = this.#pending.get(def.name) ?? [];
    queue.push({ def, trigger, record });
    this.#pending.set(def.name, queue);
  }

  #spawn(def: WorkflowDef, trigger: Envelope, record?: WorkflowInstance): void {
    record ??= this.#newRecord(def, trigger, "running");
    record.status = "running";

    const live: Live = { controller: new AbortController(), appended: false };
    this.#live.set(record.workflowId, live);
    const running = this.#liveByName.get(def.name) ?? new Set();
    running.add(live);
    this.#liveByName.set(def.name, running);
    const ctx = this.#context(def, record, trigger, live);
    const lineage = this.#lineage(workflowOrigin(def.name), trigger, record.workflowId);

    const run = Promise.resolve()
      .then(() =>
        this.#withSecrets(trigger, (resolved) => {
          live.controller.signal.throwIfAborted();
          return def.handler(resolved, ctx);
        }),
      )
      .then(
        async (returned) => {
          if (live.controller.signal.aborted) return this.#stopped(record, trigger, live);
          const result = isJsonObject(returned) ? returned : undefined;
          this.#finish(record, result);
          await this.#recordEnd(
            WorkflowSucceeded.create({
              workflowId: record.workflowId,
              name: def.name,
              ...(result === undefined ? {} : { result }),
            }),
            lineage,
          );
          this.#settle(trigger, { status: "done", ...(result === undefined ? {} : { result }) });
          this.#ended(record);
        },
        async (err: unknown) => {
          if (live.controller.signal.aborted) return this.#stopped(record, trigger, live);
          const why = reason(err);
          this.#fail(record, why);
          await this.#recordEnd(
            WorkflowFailed.create({ workflowId: record.workflowId, name: def.name, reason: why }),
            lineage,
          );
          await this.#conclude(workflowOrigin(def.name), trigger, live, why);
          this.#ended(record);
        },
      )
      .finally(() => {
        this.#live.delete(record.workflowId);
        this.#running.delete(run);
        running.delete(live);
        this.#dequeue(def);
      });
    this.#running.add(run);
  }

  // Aborted without a restart reason means the router itself stopped.
  async #stopped(record: WorkflowInstance, trigger: Envelope, live: Live): Promise<void> {
    if (live.cancellationReason !== undefined) {
      await this.#cancel(record, trigger, live.cancellationReason, live);
      return;
    }
    record.status = "abandoned";
    this.#ended(record);
  }

  #atCapacity(def: WorkflowDef): boolean {
    return (this.#liveByName.get(def.name)?.size ?? 0) >= (def.concurrency?.limit ?? 1);
  }

  #newRecord(def: WorkflowDef, trigger: Envelope, status: WorkflowStatus): WorkflowInstance {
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

  // A trigger that never ran leaves nothing durable but a command's refusal, so
  // the log grows with work done rather than with triggers turned away.
  #drop(def: WorkflowDef, trigger: Envelope, why: string): void {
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
    record.currentStepTaskId = undefined;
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

  // Spawns the next queued trigger for this workflow, if the cap allows it and
  // the router has not been stopped in the meantime.
  #dequeue(def: WorkflowDef): void {
    if (this.#controller === undefined) return;
    if (this.#atCapacity(def)) return;
    const queue = this.#pending.get(def.name);
    const next = queue?.shift();
    if (next === undefined) return;
    this.#spawn(next.def, next.trigger, next.record);
  }

  // No instance and no `workflowId`: the command's lineage is what ties the
  // appends to it.
  #handle(def: HandlerDef, command: Envelope): void {
    const live: Live = { controller: new AbortController(), appended: false };
    this.#handling.add(live.controller);
    const metadata = this.#lineage(handlerOrigin(def.trigger.name), command);

    const run = (this.#queues.get(command.type) ?? Promise.resolve())
      .then(() =>
        this.#withSecrets(command, (resolved) => {
          live.controller.signal.throwIfAborted();
          return def.handler(resolved, this.#base(metadata, live));
        }),
      )
      .then(
        (returned) => {
          if (live.controller.signal.aborted) return;
          this.#settle(command, {
            status: "done",
            ...(isJsonObject(returned) ? { result: returned } : {}),
          });
        },
        async (err: unknown) => {
          if (live.controller.signal.aborted) return;
          const why = reason(err);
          this.#warn(`Handler for "${def.trigger.name}" failed: ${why}`);
          await this.#conclude(metadata.origin, command, live, why);
        },
      )
      .finally(() => {
        this.#handling.delete(live.controller);
        this.#running.delete(run);
        if (this.#queues.get(command.type) === run) this.#queues.delete(command.type);
      });
    this.#queues.set(command.type, run);
    this.#running.add(run);
  }

  // Synchronous without references, so a handler starts in its trigger's tick.
  #withSecrets<R>(trigger: Envelope, run: (trigger: Envelope) => Promise<R>): Promise<R> {
    const resolved = this.#log.resolveSecrets(trigger);
    return resolved instanceof Promise ? resolved.then(run) : run(resolved);
  }

  // How a thrown handler answers a command: a refusal if nothing landed, a
  // failure otherwise. An event trigger has no sender to answer.
  async #conclude(origin: string, trigger: Envelope, live: Live, why: string): Promise<void> {
    if (trigger.kind !== "command") return;
    if (live.appended) {
      this.#settle(trigger, { status: "failed", reason: why });
    } else {
      await this.#reject(origin, trigger, why);
      this.#settle(trigger, { status: "rejected", reason: why });
    }
  }

  #base(metadata: DispatchMetadata, live: Live): HandlerContext {
    return {
      attachments: this.#attachments,
      fold: this.#fold,
      emit: this.#emitter(metadata, live),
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
      tasks: bindTasks(this.#tasks, metadata, () => {
        live.appended = true;
      }),
      signal: live.controller.signal,
    };
  }

  // Fixed at spawn: a handler is one straight run, so every append shares the
  // trigger as its causation.
  #lineage(origin: string, trigger: Envelope, workflowId?: string): DispatchMetadata {
    return {
      origin,
      workflowId,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
    };
  }

  #emitter(metadata: DispatchMetadata, live: Live): WorkflowEmit {
    return async (pending) => {
      live.appended = true;
      const [envelope] = await this.#log.append(pending, metadata);
      return envelope!;
    };
  }

  readonly #fold: Fold;

  #context(
    def: WorkflowDef,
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
      live.appended = true;
      const { taskId, outcome } = await this.#executor.run(
        {
          workflowId: record.workflowId,
          workflow: def.name,
          command: spec.command,
          cwd: spec.cwd,
          result: spec.result === undefined ? undefined : z.object(spec.result),
          reopen: spec.reopen,
          lineage: metadata,
        },
        {
          signal,
          onDispatched: (taskId) => {
            record.currentStepTaskId = taskId;
          },
        },
      );
      record.currentStepTaskId = undefined;
      if (outcome.status === "failed") {
        throw new WorkflowStepFailure(taskId, outcome.data);
      }
      record.stepsCompleted += 1;
      return outcome.data;
    }) as Execute;

    return { ...this.#base(metadata, live), execute, workflowId: record.workflowId };
  }

  // No `workflowId`: the instance produced nothing, and an id here would make the
  // boot replay record an abandoned instance for every past refusal.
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

  #finish(record: WorkflowInstance, result: Record<string, unknown> | undefined): void {
    record.status = "done";
    record.currentStepTaskId = undefined;
    record.endedAtPosition = this.#position;
    record.result = result;
  }

  // The durable end of the instance, under its lineage. A failed append is a
  // warning: the instance's memory record still says how it went.
  async #recordEnd(pending: PendingEvent, lineage: DispatchMetadata): Promise<void> {
    try {
      await this.#log.append(pending, lineage);
    } catch (err) {
      this.#warn(`Could not record the end of workflow instance: ${reason(err)}`);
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
    record.currentStepTaskId = undefined;
    record.endedAtPosition = this.#position;
    record.error = why;
    this.#warn(`Workflow "${record.name}" instance ${record.workflowId} failed: ${why}`);
  }

  // An outcome for an instance with no live handler. Its record may not exist
  // at all when the outcome predates anything else the log holds for it, so one
  // is created rather than dropping the fact that the work landed.
  #recordOrphaned(workflowId: string, event: Envelope): void {
    if (!this.#outcomeTypes.has(event.type)) return;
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
      taskId: event.taskId,
    });
  }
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
      return {
        ...base,
        status: "succeeded",
        ...(record.result === undefined ? {} : { result: record.result }),
      };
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

// One waiter on `key` until it is called or `signal` fires, which resolves it
// with undefined.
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
