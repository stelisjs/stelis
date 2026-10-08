// Fires saved triggers on live entries: match `on`, render `dispatch`, append the
// command under the trigger's origin. History never fires a trigger.

import { z } from "zod";
import { reason } from "../client/http.js";
import type { Envelope, EventKind } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { inspectInputSchema } from "../tasks/schema-inspection.js";
import { SendChatMessage, type SavedTrigger, type Trigger } from "../stelisEvents.js";

export const TRIGGER_ORIGIN_PREFIX = "trigger:";

export function triggerOrigin(id: string): string {
  return `${TRIGGER_ORIGIN_PREFIX}${id}`;
}

// How many trigger dispatches one causation chain may hold before an entry on
// it fires no trigger: a trigger that messages the bot whose replies it reacts
// to would otherwise run forever.
export const TRIGGER_HOP_LIMIT = 10;

// How many live entries keep their hop count. A chain only grows while live, so
// an entry that has aged out counting as zero is the same as a fresh start.
const HOPS_KEPT = 10_000;

export interface TriggerDispatcherOptions {
  log: EventLog;
  triggers: { list(): readonly SavedTrigger[] };
  // Whether a bot `stelis.SendChatMessage` names can take the message now.
  bots?: { get(id: string): unknown };
  warn?(message: string): void;
  hopsKept?: number;
}

export class TriggerDispatcher {
  readonly #log: EventLog;
  readonly #triggers: TriggerDispatcherOptions["triggers"];
  readonly #bots: TriggerDispatcherOptions["bots"];
  readonly #warn: (message: string) => void;
  readonly #hops = new Map<string, number>();
  readonly #hopsKept: number;
  #unsubscribe: (() => void) | undefined;

  constructor(options: TriggerDispatcherOptions) {
    this.#log = options.log;
    this.#triggers = options.triggers;
    this.#bots = options.bots;
    this.#warn = options.warn ?? (() => {});
    this.#hopsKept = options.hopsKept ?? HOPS_KEPT;
  }

  start(): void {
    if (this.#unsubscribe) throw new Error("TriggerDispatcher is already started.");
    this.#unsubscribe = this.#log.subscribe((entry) => {
      const hops = this.#count(entry);
      if (entry.origin.startsWith(TRIGGER_ORIGIN_PREFIX)) return;
      const matching = this.#triggers.list().filter((trigger) => matchesTrigger(trigger, entry));
      if (matching.length === 0) return;
      if (hops >= TRIGGER_HOP_LIMIT) {
        for (const trigger of matching) {
          this.#warn(
            `Trigger "${trigger.id}" did not fire on ${entry.kind} "${entry.type}": ` +
              `its causation chain holds ${TRIGGER_HOP_LIMIT} trigger dispatches, the limit.`,
          );
        }
        return;
      }
      void this.#dispatch(matching, entry);
    });
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  // Every live entry is counted before any matching, since any entry can sit in a chain.
  #count(entry: Envelope): number {
    const inherited =
      entry.causationId === undefined ? 0 : (this.#hops.get(entry.causationId) ?? 0);
    const hops = inherited + (entry.origin.startsWith(TRIGGER_ORIGIN_PREFIX) ? 1 : 0);
    this.#hops.set(entry.id, hops);
    if (this.#hops.size > this.#hopsKept) {
      const [oldest] = this.#hops.keys();
      this.#hops.delete(oldest!);
    }
    return hops;
  }

  async #dispatch(triggers: readonly SavedTrigger[], entry: Envelope): Promise<void> {
    for (const trigger of triggers) {
      const payload = renderTriggerPayload(
        trigger.dispatch.payload,
        entry,
        this.#log.definition("command", trigger.dispatch.type)?.schema,
      );
      if (this.#unavailableBot(trigger, payload)) continue;
      try {
        await this.#log.append(
          { kind: "command", type: trigger.dispatch.type, payload },
          {
            origin: triggerOrigin(trigger.id),
            causationId: entry.id,
            correlationId: entry.correlationId,
            external: true,
          },
        );
      } catch (error) {
        this.#warn(
          `Trigger "${trigger.id}" could not dispatch "${trigger.dispatch.type}" on ` +
            `${entry.kind} "${entry.type}": ${reason(error)}`,
        );
      }
    }
  }

  #unavailableBot(trigger: SavedTrigger, payload: unknown): boolean {
    if (trigger.dispatch.type !== SendChatMessage.name || this.#bots === undefined) return false;
    const bot = (payload as { bot?: unknown } | undefined)?.bot;
    if (typeof bot !== "string" || this.#bots.get(bot) !== undefined) return false;
    this.#warn(`Trigger "${trigger.id}" was skipped: bot "${bot}" is unavailable.`);
    return true;
  }
}

export function unknownTriggerType(
  trigger: Trigger,
  known: (kind: EventKind, type: string) => boolean,
): string | undefined {
  if (!known(trigger.on.kind, trigger.on.type))
    return `names unknown ${trigger.on.kind} "${trigger.on.type}"`;
  if (!known("command", trigger.dispatch.type))
    return `dispatches unknown command "${trigger.dispatch.type}"`;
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

export function matchesTrigger(trigger: Trigger, entry: Envelope): boolean {
  const { on } = trigger;
  if (on.kind !== entry.kind || on.type !== entry.type) return false;
  return Object.entries(on.where ?? {}).every(([path, expected]) => {
    const actual = readPath(entry.payload, path);
    return Array.isArray(expected) ? (expected as unknown[]).includes(actual) : actual === expected;
  });
}

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;
const WHOLE_PLACEHOLDER = /^\{\{\s*([\w.]+)\s*\}\}$/;

const holdsPlaceholder = (value: unknown): boolean =>
  typeof value === "string"
    ? new RegExp(PLACEHOLDER.source).test(value)
    : Array.isArray(value)
      ? value.some(holdsPlaceholder)
      : value !== null && typeof value === "object" && Object.values(value).some(holdsPlaceholder);

// The top-level fields a command's schema declares as strings, where a
// whole-value placeholder renders as text rather than passing the raw value on.
const stringFields = new WeakMap<z.ZodType, ReadonlySet<string>>();

function stringFieldsOf(schema: z.ZodType | undefined): ReadonlySet<string> {
  if (schema === undefined) return new Set();
  let fields = stringFields.get(schema);
  if (fields === undefined) {
    const properties = inspectInputSchema(schema).schema["properties"] as
      Record<string, { type?: unknown }> | undefined;
    fields = new Set(
      Object.entries(properties ?? {})
        .filter(([, property]) => property.type === "string")
        .map(([name]) => name),
    );
    stringFields.set(schema, fields);
  }
  return fields;
}

/**
 * What a dispatch payload gets wrong before any entry fires: a required field
 * of the command it never sets, or a value with no placeholder in it that the
 * command's schema refuses. Placeholders are only known once an entry arrives.
 */
export function checkDispatchPayload(
  payload: Record<string, unknown>,
  schema: z.ZodType,
): string | undefined {
  const inspected = inspectInputSchema(schema).schema;
  const required = (inspected["required"] as string[] | undefined) ?? [];
  const missing = required.find((field) => !(field in payload));
  if (missing !== undefined) return `never sets its required field "${missing}"`;
  if (!(schema instanceof z.ZodObject)) return undefined;
  const literal = Object.fromEntries(
    Object.entries(payload).filter(([, value]) => !holdsPlaceholder(value)),
  );
  const parsed = schema.partial().safeParse(literal);
  if (parsed.success) return undefined;
  const issue = parsed.error.issues[0]!;
  return `sets "${issue.path.join(".")}" to a value the command refuses: ${issue.message}`;
}

// A field or item whose whole-value placeholder resolves to nothing is left out.
const OMITTED = Symbol("omitted");

/**
 * Strings interpolate the envelope. A string that is exactly one placeholder
 * passes the raw value through, so `"{{payload.attachments}}"` dispatches the
 * array rather than its JSON text, except into a field `schema` declares as a
 * string, where it renders as text; an unresolved one omits the field.
 */
export function renderTriggerPayload(
  payload: Record<string, unknown>,
  entry: Envelope,
  schema?: z.ZodType,
): Record<string, unknown> {
  const text = stringFieldsOf(schema);
  return Object.fromEntries(
    Object.entries(payload)
      .map(([key, item]) => [key, text.has(key) ? renderText(item, entry) : render(item, entry)])
      .filter(([, item]) => item !== OMITTED),
  );
}

function renderText(value: unknown, entry: Envelope): unknown {
  if (typeof value !== "string") return value;
  const whole = WHOLE_PLACEHOLDER.exec(value);
  if (whole === null) return renderTriggerText(value, entry);
  const resolved = readPath(entry, whole[1]!);
  return resolved === MISSING || resolved === undefined ? OMITTED : renderTriggerText(value, entry);
}

function render(value: unknown, entry: Envelope): unknown {
  if (typeof value === "string") {
    const whole = WHOLE_PLACEHOLDER.exec(value);
    if (whole === null) return renderTriggerText(value, entry);
    const resolved = readPath(entry, whole[1]!);
    if (resolved === MISSING || resolved === undefined) return OMITTED;
    return resolved instanceof Date ? resolved.toISOString() : resolved;
  }
  if (Array.isArray(value))
    return value.map((item) => render(item, entry)).filter((item) => item !== OMITTED);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [key, render(item, entry)])
        .filter(([, item]) => item !== OMITTED),
    );
  return value;
}

/** A placeholder embedded in longer text that resolves to nothing stays literal. */
export function renderTriggerText(template: string, entry: Envelope): string {
  return template.replace(PLACEHOLDER, (placeholder, path: string) => {
    const value = readPath(entry, path);
    if (value === MISSING || value === undefined) return placeholder;
    if (value === null) return "";
    if (typeof value === "string") return value;
    if (value instanceof Date) return value.toISOString();
    return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  });
}
