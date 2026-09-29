import { attachmentSchema, type Attachment } from "./attachment.js";
import { reason } from "../client/http.js";
import type { Envelope, EventKind } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import type { BotTrigger } from "../stelisEvents.js";
import { botOrigin } from "./bot.js";

interface BotTriggerSource {
  triggers(): Iterable<{ botId: string; triggers: readonly BotTrigger[] }>;
}

interface BotTriggerChats {
  receiveForBot(
    botId: string,
    content: string,
    causationId?: string,
    attachments?: Attachment[],
  ): Promise<unknown>;
}

const attachmentsSchema = attachmentSchema.array();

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
        const own = event.origin === botOrigin(botId);
        const matching = triggers.filter(
          (trigger) => (trigger.from === "self") === own && matchesTrigger(trigger, event),
        );
        if (matching.length > 0) void this.#deliver(botId, matching, event);
      }
    });
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  async #deliver(botId: string, triggers: readonly BotTrigger[], event: Envelope): Promise<void> {
    for (const trigger of triggers) {
      try {
        if (trigger.send) {
          await this.#log.append(
            {
              kind: "command",
              type: trigger.send.type,
              payload: renderTriggerPayload(trigger.send.payload, event),
            },
            { origin: botOrigin(botId), causationId: event.id, correlationId: event.correlationId },
          );
        } else {
          await this.#chats.receiveForBot(
            botId,
            renderTriggerMessage(trigger.message ?? "", event),
            event.id,
            this.#attachments(botId, event),
          );
        }
      } catch (error) {
        this.#warn(
          `Bot "${botId}" trigger on ${event.kind} "${event.type}" was not delivered: ${reason(error)}`,
        );
      }
    }
  }

  #attachments(botId: string, event: Envelope): Attachment[] | undefined {
    const value = readPath(event.payload, "attachments");
    if (value === MISSING) return undefined;
    const parsed = attachmentsSchema.safeParse(value);
    if (parsed.success) return parsed.data;
    this.#warn(
      `Bot "${botId}" trigger on ${event.kind} "${event.type}" has invalid attachments; delivering text only.`,
    );
    return undefined;
  }
}

export function unknownTriggerType(
  trigger: BotTrigger,
  known: (kind: EventKind, type: string) => boolean,
): string | undefined {
  if (!known(trigger.kind, trigger.type)) return `names unknown ${trigger.kind} "${trigger.type}"`;
  if (trigger.send && !known("command", trigger.send.type))
    return `sends unknown command "${trigger.send.type}"`;
  return undefined;
}

const MISSING = Symbol("missing");

function readPath(root: unknown, path: string): unknown {
  let value = root;
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return MISSING;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export function matchesTrigger(trigger: BotTrigger, event: Envelope): boolean {
  if (trigger.kind !== event.kind || trigger.type !== event.type) return false;
  return Object.entries(trigger.where ?? {}).every(([path, expected]) => {
    const actual = readPath(event.payload, path);
    return Array.isArray(expected) ? (expected as unknown[]).includes(actual) : actual === expected;
  });
}

export function renderTriggerPayload(payload: unknown, event: Envelope): unknown {
  if (typeof payload === "string") return renderTriggerMessage(payload, event);
  if (Array.isArray(payload)) return payload.map((item) => renderTriggerPayload(item, event));
  if (payload !== null && typeof payload === "object")
    return Object.fromEntries(
      Object.entries(payload).map(([key, value]) => [key, renderTriggerPayload(value, event)]),
    );
  return payload;
}

/** A path that resolves to nothing stays literal. */
export function renderTriggerMessage(template: string, event: Envelope): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (placeholder, path: string) => {
    const value = readPath(event, path);
    if (value === MISSING || value === undefined) return placeholder;
    if (value === null) return "";
    if (typeof value === "string") return value;
    if (value instanceof Date) return value.toISOString();
    return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  });
}
