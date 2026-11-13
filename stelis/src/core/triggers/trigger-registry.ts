import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope } from "../events/event.js";
import type { EventLog } from "../events/event-log.js";
import { ConcurrencyError } from "../events/ports.js";
import { InvalidTriggers, TriggersConflict } from "../runs/errors.js";
import {
  SendChatMessage,
  TriggerAdded,
  TriggerChanged,
  triggerDispatch,
  triggerOn,
  TriggerRemoved,
  type SavedTrigger,
} from "../system/stelis-events.js";
import { checkDispatchPayload, unknownTriggerType } from "./trigger-dispatcher.js";
import { foldTrigger } from "./trigger-fold.js";

export const TRIGGERS_STREAM = "triggers";

const saveInput = z.object({
  triggers: z.array(
    z.object({ on: triggerOn, dispatch: triggerDispatch, id: z.string().min(1).optional() }),
  ),
  version: z.number().int().nonnegative(),
});

type Candidate = z.infer<typeof saveInput>["triggers"][number];

export interface TriggerList {
  triggers: SavedTrigger[];
  version: number;
}

export interface TriggerRegistryOptions {
  log: EventLog;
  bots?: { knows(id: string): boolean };
}

export interface TriggerStore {
  snapshot(): TriggerList;
  save(input: unknown): Promise<TriggerList>;
}

export class TriggerRegistry {
  readonly #log: EventLog;
  readonly #bots: TriggerRegistryOptions["bots"];
  readonly #triggers = new Map<string, SavedTrigger>();
  #list?: SavedTrigger[];
  #version = 0;
  #position = 0;
  #unsubscribe?: () => void;

  constructor(options: TriggerRegistryOptions) {
    this.#log = options.log;
    this.#bots = options.bots;
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("TriggerRegistry is already started.");
    }
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (event.streamId !== TRIGGERS_STREAM) {
        return;
      }
      if (replaying) {
        pending.push(event);
      } else {
        this.#apply(event);
      }
    });
    try {
      for await (const event of this.#log.read({ streamId: TRIGGERS_STREAM })) {
        this.#apply(event);
      }
      for (const event of pending) {
        this.#apply(event);
      }
      replaying = false;
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  snapshot(): TriggerList {
    return { triggers: this.list(), version: this.#version };
  }

  list(): SavedTrigger[] {
    return (this.#list ??= [...this.#triggers.values()]);
  }

  /**
   * Replaces the saved list with `triggers`, as one append of the events that
   * take the saved list there: a trigger without an `id` is added, a saved id
   * missing from the list is removed, a changed one is replaced. A list equal to
   * what is saved appends nothing.
   */
  async save(input: unknown): Promise<TriggerList> {
    const parsed = saveInput.safeParse(input);
    if (!parsed.success) {
      throw new InvalidTriggers("Request body must be { triggers, version }.", parsed.error.issues);
    }
    const { triggers, version } = parsed.data;
    if (version !== this.#version) {
      throw new TriggersConflict();
    }
    const seen = new Set<string>();
    for (const candidate of triggers) {
      this.#check(candidate, seen);
    }

    const events = this.#changes(triggers, seen);
    if (events.length === 0) {
      return this.snapshot();
    }

    let appended: Envelope[];
    try {
      appended = await this.#log.append(events, {
        origin: "api",
        streamId: TRIGGERS_STREAM,
        expectedVersion: version,
      });
    } catch (error) {
      if (error instanceof ConcurrencyError) {
        throw new TriggersConflict();
      }
      throw error;
    }
    for (const event of appended) {
      this.#apply(event);
    }
    return this.snapshot();
  }

  #check(candidate: Candidate, seen: Set<string>): void {
    const issue =
      unknownTriggerType(candidate, (kind, type) => this.#log.has(kind, type)) ??
      checkDispatchPayload(
        candidate.dispatch.payload,
        this.#log.definition("command", candidate.dispatch.type)!.schema,
      );
    if (issue) {
      throw new InvalidTriggers(`A trigger ${issue}.`);
    }
    if (candidate.id !== undefined) {
      if (!this.#triggers.has(candidate.id)) {
        throw new InvalidTriggers(`Trigger "${candidate.id}" is not saved.`);
      }
      if (seen.has(candidate.id)) {
        throw new InvalidTriggers(`Trigger "${candidate.id}" is listed twice.`);
      }
      seen.add(candidate.id);
    }
    if (candidate.dispatch.type !== SendChatMessage.name) {
      return;
    }
    const bot = candidate.dispatch.payload["bot"];
    if (typeof bot !== "string" || !(this.#bots?.knows(bot) ?? false)) {
      throw new InvalidTriggers(
        `A trigger sends a chat message to ${typeof bot === "string" ? `unknown bot "${bot}"` : "no bot"}.`,
      );
    }
  }

  #changes(triggers: Candidate[], kept: Set<string>) {
    const events = [];
    for (const id of this.#triggers.keys()) {
      if (!kept.has(id)) {
        events.push(TriggerRemoved.create({ id }));
      }
    }
    for (const candidate of triggers) {
      const { id, on, dispatch } = candidate;
      if (id === undefined) {
        events.push(TriggerAdded.create({ id: uuidv7(), on, dispatch }));
        continue;
      }
      if (!sameTrigger(this.#triggers.get(id)!, candidate)) {
        events.push(TriggerChanged.create({ id, on, dispatch }));
      }
    }
    return events;
  }

  #apply(event: Envelope): void {
    if (event.position <= this.#position) {
      return;
    }
    this.#position = event.position;
    const version = foldTrigger(this.#triggers, event, this.#version);
    if (version === undefined) {
      return;
    }
    this.#version = version;
    this.#list = undefined;
  }
}

function sameTrigger(saved: SavedTrigger, candidate: Pick<SavedTrigger, "on" | "dispatch">) {
  return (
    JSON.stringify([saved.on, saved.dispatch]) ===
    JSON.stringify([candidate.on, candidate.dispatch])
  );
}
