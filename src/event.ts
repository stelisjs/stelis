// The event contract: the envelope Orchid stamps, the `event()` helper users
// define name + payload with, and the registry every append is validated against.

import type { z } from "zod";

// The framework-owned envelope wrapping every stored event. Users define name +
// payload only (via `event()`); these fields are stamped at append time.
export interface Envelope<Payload = unknown> {
  id: string;
  type: string;
  payload: Payload;
  causationId?: string;
  correlationId: string;
  pipelineId?: string;
  taskId?: string;
  origin: string;
  timestamp: Date;
  position: number;
  streamId: string;
  // Per-stream sequence number (1-based). Undefined for events on the default
  // `$all` stream, which is unversioned.
  version?: number;
}

// A constructed but not-yet-appended event: name + validated payload, no envelope.
export interface PendingEvent<Payload = unknown> {
  type: string;
  payload: Payload;
}

export interface EventDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> {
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

// The event-name namespace Orchid owns: the lifecycle transitions it announces
// itself. A user event may not use it, and it is never accepted over generic emit.
export const RESERVED_EVENT_PREFIX = "orchid.";

export function isReservedEventName(name: string): boolean {
  return name.startsWith(RESERVED_EVENT_PREFIX);
}

export function event<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): EventDef<Name, Schema> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Event name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Orchid system events.`,
    );
  }
  return makeEventDef(name, schema);
}

// Bypasses the reserved-namespace guard. Not part of the public API — used only
// to define Orchid's own system events.
export function systemEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): EventDef<Name, Schema> {
  return makeEventDef(name, schema);
}

export type EventRegistry = Map<string, EventDef>;

export function buildEventRegistry(
  events: Record<string, EventDef>,
): EventRegistry {
  const registry: EventRegistry = new Map();
  for (const def of Object.values(events)) {
    if (registry.has(def.name)) {
      throw new Error(`Duplicate event name: "${def.name}".`);
    }
    registry.set(def.name, def);
  }
  return registry;
}
