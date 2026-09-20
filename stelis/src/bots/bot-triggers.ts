import { reason } from "../client/http.js";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import type { BotTrigger } from "../stelisEvents.js";
import { botOrigin } from "./bot.js";

interface BotTriggerSource {
  triggers(): Iterable<{ botId: string; triggers: readonly BotTrigger[] }>;
}

interface BotTriggerChats {
  receiveForBot(botId: string, content: string, causationId?: string): Promise<unknown>;
}

// Live entries only: nothing in history starts a session.
export class BotTriggers {
  readonly #log: EventLog;
  readonly #bots: BotTriggerSource;
  readonly #chats: BotTriggerChats;
  readonly #warn: (message: string) => void;
  #unsubscribe: (() => void) | undefined;

  constructor(options: {
    log: EventLog;
    bots: BotTriggerSource;
    chats: BotTriggerChats;
    warn?(message: string): void;
  }) {
    this.#log = options.log;
    this.#bots = options.bots;
    this.#chats = options.chats;
    this.#warn = options.warn ?? (() => {});
  }

  start(): void {
    if (this.#unsubscribe) throw new Error("BotTriggers is already started.");
    this.#unsubscribe = this.#log.subscribe((event) => {
      for (const { botId, triggers } of this.#bots.triggers()) {
        if (event.origin === botOrigin(botId)) continue;
        if (triggers.some((trigger) => matches(trigger, event)))
          void this.#deliver(botId, triggers, event);
      }
    });
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  async #deliver(botId: string, triggers: readonly BotTrigger[], event: Envelope): Promise<void> {
    for (const trigger of triggers) {
      if (!matches(trigger, event)) continue;
      try {
        await this.#chats.receiveForBot(
          botId,
          renderTriggerMessage(trigger.message, event),
          event.id,
        );
      } catch (error) {
        this.#warn(
          `Bot "${botId}" trigger on ${event.kind} "${event.type}" was not delivered: ${reason(error)}`,
        );
      }
    }
  }
}

const matches = (trigger: BotTrigger, event: Envelope) =>
  trigger.kind === event.kind && trigger.type === event.type;

/** A path that resolves to nothing stays literal. */
export function renderTriggerMessage(template: string, event: Envelope): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (placeholder, path: string) => {
    let value: unknown = event;
    for (const key of path.split(".")) {
      if (value === null || typeof value !== "object" || !Object.hasOwn(value, key))
        return placeholder;
      value = (value as Record<string, unknown>)[key];
    }
    if (value === undefined) return placeholder;
    if (value === null) return "";
    if (typeof value === "string") return value;
    if (value instanceof Date) return value.toISOString();
    return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  });
}
