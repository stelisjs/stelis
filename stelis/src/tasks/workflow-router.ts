// Where workflows actually run: one handler per trigger event, its awaited steps
// handed to the executor, and the in-memory instance registry the dashboard reads.
// Instances share the envelope's `pipelineId` field with pipelines, so a
// `workflow:<name>` origin is what says an id is ours.

import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { CommandRejected } from "../stelisEvents.js";
import { stelisTasks } from "../stelisTasks.js";
import type { OrphanedOutcome } from "./pipeline-router.js";
import { bindTasks } from "./runtime.js";
import type { WarningHook } from "./task-board.js";
import type { DispatchMetadata, TaskDef } from "./task.js";
import {
  workflowNameFromOrigin,
  workflowOrigin,
  WorkflowStepFailure,
  type Execute,
  type ExecuteSpec,
  type StepExecutor,
  type WorkflowContext,
  type WorkflowDef,
  type WorkflowEmit,
} from "./workflow.js";

export type WorkflowStatus = "running" | "done" | "failed" | "abandoned";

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
  orphanedOutcomes: OrphanedOutcome[];
}

// A replay only learns a name from a `workflow:<name>` origin in the log.
export const UNKNOWN_WORKFLOW_NAME = "unknown";

const noop: WarningHook = () => {};

export interface WorkflowRouterOptions {
  log: EventLog;
  workflows: readonly WorkflowDef[];
  // The PTY host under `stelis start`; tests script outcomes instead.
  executor: StepExecutor;
  // `config.tasks`: the registry each handler's `tasks` is bound from.
  tasks?: Record<string, TaskDef>;
  warn?: WarningHook;
}

/**
 * Spawns an instance per trigger event and runs its handler to completion, the
 * way {@link PipelineRouter} does for machines.
 *
 * Nothing here throws at its caller: a handler that rejects fails its instance
 * and the process stays up.
 */
export class WorkflowRouter {
  readonly #log: EventLog;
  readonly #executor: StepExecutor;
  readonly #tasks: Record<string, TaskDef>;
  readonly #warn: WarningHook;
  readonly #byTrigger = new Map<string, WorkflowDef[]>();
  // Which of an instance's events count as an orphan once its handler is gone.
  readonly #outcomeTypes = new Set<string>();
  readonly #instances = new Map<string, WorkflowInstance>();
  readonly #live = new Map<string, { controller: AbortController; appended: boolean }>();
  readonly #foreignIds = new Set<string>();
  readonly #running = new Set<Promise<void>>();
  #position = 0;
  #controller: AbortController | undefined;

  constructor(options: WorkflowRouterOptions) {
    this.#log = options.log;
    this.#executor = options.executor;
    this.#tasks = options.tasks ?? {};
    this.#warn = options.warn ?? noop;

    const names = new Set<string>();
    for (const def of options.workflows) {
      if (names.has(def.name)) {
        throw new Error(`Duplicate workflow name: "${def.name}".`);
      }
      names.add(def.name);
      const forTrigger = this.#byTrigger.get(def.trigger.name);
      if (forTrigger === undefined) {
        this.#byTrigger.set(def.trigger.name, [def]);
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
    if (this.#controller) {
      throw new Error("WorkflowRouter is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    for await (const event of this.#log.read({ kinds: ["event", "command"] })) {
      this.#abandon(event);
    }

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`WorkflowRouter live tail stopped: ${reason(err)}`);
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      fromPosition: this.#position,
      signal,
      kinds: ["event", "command"],
    });
    for await (const event of events) {
      this.#route(event);
    }
  }

  // Aborts every live handler, killing the step each one awaits. Records stay.
  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    for (const { controller } of this.#live.values()) {
      controller.abort();
    }
  }

  // An outcome addressed to an instance that is not live is orphaned.
  isLive(workflowId: string): boolean {
    return this.#live.has(workflowId);
  }

  // In spawn order, as copies: a reader cannot mutate the registry.
  snapshot(): WorkflowInstance[] {
    return [...this.#instances.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map((instance) => ({
        ...instance,
        orphanedOutcomes: [...instance.orphanedOutcomes],
      }));
  }

  // The first event carrying an id bears the owning origin, so an id first seen
  // without a `workflow:` one is a pipeline's, and is remembered as such: the
  // events after it say nothing about the owner.
  #isOurs(workflowId: string, origin: string): boolean {
    if (this.#foreignIds.has(workflowId)) return false;
    if (this.#instances.has(workflowId)) return true;
    if (workflowNameFromOrigin(origin) !== undefined) return true;
    this.#foreignIds.add(workflowId);
    return false;
  }

  // Records the instance a historical id belonged to as abandoned.
  #abandon(event: Envelope): void {
    this.#position = Math.max(this.#position, event.position);
    const workflowId = event.pipelineId;
    if (workflowId === undefined) return;
    if (!this.#isOurs(workflowId, event.origin)) return;

    const known = this.#instances.get(workflowId);
    if (known !== undefined) {
      if (known.name === UNKNOWN_WORKFLOW_NAME) {
        known.name = workflowNameFromOrigin(event.origin) ?? known.name;
      }
      return;
    }
    this.#instances.set(workflowId, {
      workflowId,
      name: workflowNameFromOrigin(event.origin) ?? UNKNOWN_WORKFLOW_NAME,
      status: "abandoned",
      stepsCompleted: 0,
      startedAtPosition: event.position,
      triggerEventId: event.causationId,
      orphanedOutcomes: [],
    });
  }

  // A live instance gets its outcomes through the executor's wait, not the bus,
  // so routing only orphans what no handler is left to receive, then spawns.
  #route(event: Envelope): void {
    if (event.position <= this.#position) return;
    this.#position = event.position;

    try {
      const workflowId = event.pipelineId;
      if (
        workflowId !== undefined &&
        this.#isOurs(workflowId, event.origin) &&
        !this.#live.has(workflowId)
      ) {
        this.#recordOrphaned(workflowId, event);
      }
      for (const def of this.#byTrigger.get(event.type) ?? []) {
        this.#spawn(def, event);
      }
    } catch (err) {
      this.#warn(`WorkflowRouter failed to route "${event.type}": ${reason(err)}`);
    }
  }

  #spawn(def: WorkflowDef, trigger: Envelope): void {
    const record: WorkflowInstance = {
      // A uuid rather than a per-process counter: ids restart-collide otherwise,
      // and a late outcome would be routed into an unrelated fresh instance.
      workflowId: uuidv7(),
      name: def.name,
      status: "running",
      stepsCompleted: 0,
      startedAtPosition: trigger.position,
      triggerEventId: trigger.id,
      orphanedOutcomes: [],
    };
    this.#instances.set(record.workflowId, record);

    const controller = new AbortController();
    const live = { controller, appended: false };
    this.#live.set(record.workflowId, live);
    const ctx = this.#context(def, record, trigger, live);

    const run = Promise.resolve()
      .then(() => def.handler(trigger, ctx))
      .then(
        () => this.#finish(record),
        async (err: unknown) => {
          const why = reason(err);
          this.#fail(record, why);
          if (trigger.kind === "command" && !live.appended) {
            await this.#reject(def, trigger, why);
          }
        },
      )
      .finally(() => {
        this.#live.delete(record.workflowId);
        this.#running.delete(run);
      });
    this.#running.add(run);
  }

  // Fixed at spawn: a handler is one straight run, so every append of the
  // instance shares the trigger as its causation.
  #context(
    def: WorkflowDef,
    record: WorkflowInstance,
    trigger: Envelope,
    live: { controller: AbortController; appended: boolean },
  ): WorkflowContext {
    const { signal } = live.controller;
    const metadata: DispatchMetadata = {
      origin: workflowOrigin(def.name),
      pipelineId: record.workflowId,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
    };
    const emit: WorkflowEmit = async (pending) => {
      live.appended = true;
      const [envelope] = await this.#log.append(pending, metadata);
      return envelope!;
    };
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

    return {
      execute,
      tasks: bindTasks(this.#tasks, metadata, () => {
        live.appended = true;
      }),
      emit,
      workflowId: record.workflowId,
      signal,
    };
  }

  // No `pipelineId`: the instance produced nothing, and an id here would make the
  // boot replay record an abandoned instance for every past refusal.
  async #reject(def: WorkflowDef, trigger: Envelope, why: string): Promise<void> {
    try {
      await this.#log.append(
        CommandRejected.create({ commandId: trigger.id, command: trigger.type, reason: why }),
        {
          origin: workflowOrigin(def.name),
          causationId: trigger.id,
          correlationId: trigger.correlationId,
        },
      );
    } catch (err) {
      this.#warn(`Workflow "${def.name}" could not record a rejected command: ${reason(err)}`);
    }
  }

  #finish(record: WorkflowInstance): void {
    record.status = "done";
    record.currentStepTaskId = undefined;
    record.endedAtPosition = this.#position;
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

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
