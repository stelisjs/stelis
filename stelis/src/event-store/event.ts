import type { z } from "zod";

export const EVENT_KINDS = ["event", "command"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface Envelope<Payload = unknown> {
  id: string;
  kind: EventKind;
  type: string;
  payload: Payload;
  causationId?: string;
  correlationId: string;
  workflowId?: string;
  runId?: string;
  origin: string;
  timestamp: Date;
  position: number;
  streamId: string;
  version?: number;
}

export const DEFAULT_STREAM = "$all";

export interface PendingEvent<Payload = unknown> {
  kind?: "event";
  type: string;
  payload: Payload;
}

export interface EventDef<Name extends string = string, Schema extends z.ZodType = z.ZodType> {
  readonly kind: "event";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.input<Schema>): PendingEvent<z.infer<Schema>>;
  is(e: Envelope): e is Envelope<z.infer<Schema>>;
}

function makeEventDef<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): EventDef<Name, Schema> {
  return {
    kind: "event",
    name,
    schema,
    create(payload) {
      return { type: name, payload: schema.parse(payload) };
    },
    is(e): e is Envelope<z.infer<Schema>> {
      return e.type === name;
    },
  };
}

export const RESERVED_EVENT_PREFIX = "stelis.";

export function isReservedEventName(name: string): boolean {
  return name.startsWith(RESERVED_EVENT_PREFIX);
}

export function event<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): EventDef<Name, Schema> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Event name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Stelis system events.`,
    );
  }
  return makeEventDef(name, schema);
}

export function systemEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): EventDef<Name, Schema> {
  return makeEventDef(name, schema);
}

export type EventRegistry = Map<string, EventDef>;

export function isEventDef(value: unknown): value is EventDef {
  const def = value as EventDef | undefined;
  return (
    def?.kind === "event" &&
    typeof def?.name === "string" &&
    typeof def?.create === "function" &&
    typeof def?.is === "function" &&
    typeof def?.schema?.parse === "function"
  );
}

export function buildEventRegistry(events: Record<string, EventDef>): EventRegistry {
  const registry: EventRegistry = new Map();
  const exportedAs = new Map<string, string>();
  for (const [key, def] of Object.entries(events)) {
    if ((def as { kind?: unknown } | undefined)?.kind === "command") {
      throw new Error(
        `Export "${key}" is a command definition; it belongs in \`commands\`, not \`events\`.`,
      );
    }
    if (!isEventDef(def)) {
      throw new Error(
        `Export "${key}" is not an event definition. Every value in the events ` +
          `record must come from event(). Types may be exported freely.`,
      );
    }
    const first = exportedAs.get(def.name);
    if (first !== undefined) {
      throw new Error(
        `Duplicate event name "${def.name}": exported as both "${first}" and "${key}".`,
      );
    }
    exportedAs.set(def.name, key);
    registry.set(def.name, def);
  }
  return registry;
}
