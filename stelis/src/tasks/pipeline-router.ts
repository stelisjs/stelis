// Where pipelines actually run: one actor spawned per trigger event, every event
// carrying a live instance's `pipelineId` delivered into it, and the in-memory
// instance registry the dashboard reads.

import {
  createActor,
  type AnyActor,
  type AnyMachineSnapshot,
  type StateValue,
} from "xstate";
import { uuidv7 } from "uuidv7";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import {
  bindActorActions,
  pipelineNameFromOrigin,
  pipelineOrigin,
  type PipelineDef,
  type PipelineEmit,
} from "./pipeline.js";
import { bindTasks } from "./runtime.js";
import { CommandRejected } from "../stelisEvents.js";
import { stelisTasks } from "../stelisTasks.js";
import type { WarningHook } from "./task-board.js";
import type { TaskDef } from "./task.js";
import { workflowNameFromOrigin } from "./workflow.js";

export type PipelineStatus = "running" | "done" | "failed" | "abandoned";

// An outcome that landed with no live actor to receive it. The work is kept; a
// human re-triggers.
export interface OrphanedOutcome {
  eventId: string;
  type: string;
  position: number;
  taskId?: string;
}

// The folded-in-memory record of one pipeline instance. Machine state lives only
// here and is never written to the log, so the dashboard reads it through
// `snapshot()`.
export interface PipelineInstance {
  pipelineId: string;
  name: string;
  status: PipelineStatus;
  stateValue?: StateValue;
  context?: unknown;
  startedAtPosition: number;
  triggerEventId?: string;
  // Position of the event that drove the instance to a final state, or failed it.
  endedAtPosition?: number;
  orphanedOutcomes: OrphanedOutcome[];
}

// A running instance: its record, its actor, and the lineage the next dispatch or
// emit from one of its actions will stamp.
interface LiveInstance {
  record: PipelineInstance;
  actor: AnyActor;
  correlationId: string;
  // Id and position of the event currently being delivered.
  causationId: string;
  position: number;
  trigger: Envelope;
  appended: boolean;
}

// The name recorded for an instance whose pipeline cannot be identified: a boot
// replay only learns the name from a `pipeline:<name>` origin in the log.
export const UNKNOWN_PIPELINE_NAME = "unknown";

const noop: WarningHook = () => {};

export interface PipelineRouterOptions {
  log: EventLog;
  pipelines: readonly PipelineDef[];
  // `config.tasks`: the registry each action's `tasks` is bound from.
  tasks?: Record<string, TaskDef>;
  // Where diagnostics go, such as a failing action or a mapping that throws.
  // Defaults to a no-op.
  warn?: WarningHook;
}

/**
 * Spawns a pipeline instance per trigger event and routes every event carrying a
 * live instance's `pipelineId` into its actor. Subscribed to the live bus; at boot
 * it replays history to flag the instances that died with the previous process.
 *
 * Nothing here throws at its caller: an instance whose action fails is recorded
 * `failed` and disposed, and the process stays up.
 */
export class PipelineRouter {
  readonly #log: EventLog;
  readonly #tasks: Record<string, TaskDef>;
  readonly #warn: WarningHook;
  readonly #byTrigger = new Map<string, PipelineDef[]>();
  // The outcome events of every registered task: which of an instance's events
  // count as an orphaned outcome once its actor is gone.
  readonly #outcomeTypes = new Set<string>();
  readonly #instances = new Map<string, PipelineInstance>();
  readonly #live = new Map<string, LiveInstance>();
  readonly #foreignIds = new Set<string>();
  // Highest position handled so far; guards the replay/live-tail handover against
  // handling the same event twice.
  #position = 0;
  #controller: AbortController | undefined;

  constructor(options: PipelineRouterOptions) {
    this.#log = options.log;
    this.#tasks = options.tasks ?? {};
    this.#warn = options.warn ?? noop;

    const names = new Set<string>();
    for (const def of options.pipelines) {
      if (names.has(def.name)) {
        throw new Error(`Duplicate pipeline name: "${def.name}".`);
      }
      names.add(def.name);
      const forTrigger = this.#byTrigger.get(def.trigger.name);
      if (forTrigger === undefined) {
        this.#byTrigger.set(def.trigger.name, [def]);
      } else {
        forTrigger.push(def);
      }
    }

    for (const task of [
      ...Object.values(this.#tasks),
      ...Object.values(stelisTasks),
    ]) {
      this.#outcomeTypes.add(task.onSuccess.name);
      this.#outcomeTypes.add(task.onFail.name);
    }
  }

  /**
   * Replays history to record the instances that cannot be resumed, then follows
   * the log's live tail. The returned promise resolves once history is folded;
   * routing continues in the background until `stop()` or `signal` aborts.
   *
   * In-flight pipelines are deliberately not recovered. A machine's state is not
   * in the log, so every `pipelineId` in history is recorded `abandoned` and a
   * human re-triggers.
   */
  async start(signal?: AbortSignal): Promise<void> {
    if (this.#controller) {
      throw new Error("PipelineRouter is already started.");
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
      this.#warn(`PipelineRouter live tail stopped: ${reason(err)}`);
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

  // Stops following the live tail and disposes every live actor. The instance
  // records are retained.
  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    for (const instance of this.#live.values()) {
      instance.actor.stop();
    }
    this.#live.clear();
  }

  // Every instance this process knows about, in spawn order. The read model the
  // HTTP layer and the dashboard consume; copies, so a reader cannot mutate the
  // registry.
  snapshot(): PipelineInstance[] {
    return [...this.#instances.values()]
      .sort((a, b) => a.startedAtPosition - b.startedAtPosition)
      .map((instance) => ({
        ...instance,
        orphanedOutcomes: [...instance.orphanedOutcomes],
      }));
  }

  // Whether the instance still has an actor to receive events. An outcome
  // addressed to an instance that is not live is orphaned.
  isLive(pipelineId: string): boolean {
    return this.#live.has(pipelineId);
  }

  // Records the instance a historical `pipelineId` belonged to as abandoned. The
  // first event carrying it is a dispatch from the spawn's entry action, so its
  // causation is the trigger event and its origin names the pipeline.
  #abandon(event: Envelope): void {
    this.#position = Math.max(this.#position, event.position);
    const { pipelineId } = event;
    if (pipelineId === undefined) return;
    if (this.#isForeign(pipelineId, event.origin)) return;

    const known = this.#instances.get(pipelineId);
    if (known === undefined) {
      this.#instances.set(pipelineId, {
        pipelineId,
        name: pipelineNameFromOrigin(event.origin) ?? UNKNOWN_PIPELINE_NAME,
        status: "abandoned",
        startedAtPosition: event.position,
        triggerEventId: event.causationId,
        orphanedOutcomes: [],
      });
      return;
    }
    if (known.name === UNKNOWN_PIPELINE_NAME) {
      known.name = pipelineNameFromOrigin(event.origin) ?? known.name;
    }
  }

  // Delivers an event to the instance it is addressed to, then spawns an instance
  // of every pipeline it triggers. One event can do both: an outcome that
  // advances one instance may be another pipeline's trigger.
  #route(event: Envelope): void {
    if (event.position <= this.#position) return;
    this.#position = event.position;

    try {
      if (event.pipelineId !== undefined && !this.#isForeign(event.pipelineId, event.origin)) {
        const live = this.#live.get(event.pipelineId);
        if (live === undefined) this.#recordOrphaned(event.pipelineId, event);
        else this.#deliver(live, event);
      }
      for (const def of this.#byTrigger.get(event.type) ?? []) {
        this.#spawn(def, event);
      }
    } catch (err) {
      this.#warn(`PipelineRouter failed to route "${event.type}": ${reason(err)}`);
    }
  }

  // Workflows share this envelope field. Remembered on the first sight of a
  // `workflow:` origin: their later events carry neutral ones.
  #isForeign(pipelineId: string, origin: string): boolean {
    if (this.#foreignIds.has(pipelineId)) return true;
    if (this.#instances.has(pipelineId)) return false;
    if (workflowNameFromOrigin(origin) !== undefined) {
      this.#foreignIds.add(pipelineId);
      return true;
    }
    return false;
  }

  #spawn(def: PipelineDef, trigger: Envelope): void {
    const record: PipelineInstance = {
      // A uuid rather than a per-process counter: ids restart-collide otherwise,
      // and a late outcome would be routed into an unrelated fresh instance.
      pipelineId: uuidv7(),
      name: def.name,
      status: "running",
      startedAtPosition: trigger.position,
      triggerEventId: trigger.id,
      orphanedOutcomes: [],
    };
    this.#instances.set(record.pipelineId, record);

    // Whatever goes wrong while starting up, whether the input mapping, building
    // the actor or an entry action, the instance is recorded rather than lost.
    try {
      this.#launch(def, record, trigger);
    } catch (err) {
      const live = this.#live.get(record.pipelineId);
      this.#live.delete(record.pipelineId);
      this.#fail(record, trigger.position, reason(err));
      if (live === undefined || !live.appended) this.#reject(def.name, trigger, reason(err));
    }
  }

  #launch(def: PipelineDef, record: PipelineInstance, trigger: Envelope): void {
    const actor = createActor(def.machine, { input: def.input(trigger) });
    const instance: LiveInstance = {
      record,
      actor,
      correlationId: trigger.correlationId,
      causationId: trigger.id,
      position: trigger.position,
      trigger,
      appended: false,
    };
    this.#live.set(record.pipelineId, instance);
    bindActorActions(actor, () => this.#binding(instance));

    // Subscribed before starting: xstate rethrows an error reported with no
    // observer attached on a macrotask, which would take the process down.
    actor.subscribe({
      next: (snapshot: AnyMachineSnapshot) => {
        record.stateValue = snapshot.value;
        record.context = snapshot.context;
        if (snapshot.status === "done") this.#finish(instance);
      },
      error: (err: unknown) => this.#failed(instance, reason(err)),
    });

    // Entry actions of the initial state run here, with the trigger event as
    // their causation.
    actor.start();
  }

  #deliver(instance: LiveInstance, event: Envelope): void {
    instance.causationId = event.id;
    instance.position = event.position;
    instance.actor.send(machineEvent(event));
  }

  // A final state ends the instance: the actor is disposed and the record keeps
  // the state it ended in.
  #finish(instance: LiveInstance): void {
    this.#live.delete(instance.record.pipelineId);
    instance.record.status = "done";
    instance.record.endedAtPosition = instance.position;
    instance.actor.stop();
  }

  #fail(record: PipelineInstance, position: number, why: string): void {
    record.status = "failed";
    record.endedAtPosition = position;
    this.#warn(`Pipeline "${record.name}" instance ${record.pipelineId} failed: ${why}`);
  }

  // A live instance failing. Still on its trigger with nothing written means the
  // command it answers was refused outright.
  #failed(instance: LiveInstance, why: string): void {
    this.#live.delete(instance.record.pipelineId);
    instance.actor.stop();
    this.#fail(instance.record, instance.position, why);
    const { trigger } = instance;
    if (trigger.kind === "command" && instance.causationId === trigger.id && !instance.appended) {
      this.#reject(instance.record.name, trigger, why);
    }
  }

  // No `pipelineId`: the instance produced nothing, and an id here would make the
  // boot replay record an abandoned instance for every past refusal.
  #reject(name: string, trigger: Envelope, why: string): void {
    this.#log
      .append(
        CommandRejected.create({ commandId: trigger.id, command: trigger.type, reason: why }),
        {
          origin: pipelineOrigin(name),
          causationId: trigger.id,
          correlationId: trigger.correlationId,
        },
      )
      .catch((err: unknown) => {
        this.#warn(`Pipeline "${name}" could not record a rejected command: ${reason(err)}`);
      });
  }

  // An outcome for an instance with no live actor. Its record may not exist at all
  // when the outcome predates anything else the log holds for it, so one is
  // created rather than dropping the fact that the work landed.
  #recordOrphaned(pipelineId: string, event: Envelope): void {
    if (!this.#outcomeTypes.has(event.type)) return;
    let record = this.#instances.get(pipelineId);
    if (record === undefined) {
      record = {
        pipelineId,
        name: UNKNOWN_PIPELINE_NAME,
        status: "abandoned",
        startedAtPosition: event.position,
        orphanedOutcomes: [],
      };
      this.#instances.set(pipelineId, record);
    }
    record.orphanedOutcomes.push({
      eventId: event.id,
      type: event.type,
      position: event.position,
      taskId: event.taskId,
    });
  }

  // Built per action invocation, so `causationId` is the event being handled
  // while the rest of the scope is fixed at spawn.
  #binding(instance: LiveInstance) {
    const metadata = {
      origin: pipelineOrigin(instance.record.name),
      pipelineId: instance.record.pipelineId,
      correlationId: instance.correlationId,
      causationId: instance.causationId,
    };
    const emit: PipelineEmit = async (pending) => {
      instance.appended = true;
      const [envelope] = await this.#log.append(pending, metadata);
      return envelope!;
    };
    return {
      tasks: bindTasks(this.#tasks, metadata, () => {
        instance.appended = true;
      }),
      emit,
      onError: (err: unknown) => this.#failed(instance, reason(err)),
    };
  }
}

// The machine event an Stelis event becomes: the event name as `type`, the payload
// spread in. A payload field named `type` cannot shadow the event name.
function machineEvent(event: Envelope): { type: string } {
  const payload =
    typeof event.payload === "object" && event.payload !== null ? event.payload : {};
  return { ...payload, type: event.type };
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
