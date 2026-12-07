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
  processManagerId?: string;
  runId?: string;
  origin: string;
  timestamp: Date;
  position: number;
  streamId: string;
  version?: number;
}

export const DEFAULT_STREAM = "$all";

export interface PendingEvent<Payload = unknown, Name extends string = string> {
  kind?: "event";
  type: Name;
  payload: Payload;
}

/** Moves a payload stored at one schema version to the next. */
export type Upcaster = (payload: any) => unknown;

export interface EventOptions<Payload = any> {
  /** The current schema version; it defaults to 1. */
  version?: number;
  /** One upcaster per older version, keyed by the version it reads. */
  upcast?: Readonly<Record<number, Upcaster>>;
  /** The stream an event with this payload is appended to. */
  stream?: (payload: Payload) => string;
}

export interface EventDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> {
  readonly kind: "event";
  readonly name: Name;
  readonly schema: Schema;
  readonly version: number;
  readonly upcast: Readonly<Record<number, Upcaster>>;
  readonly stream?: (payload: z.infer<Schema>) => string;
  create(payload: z.input<Schema>): PendingEvent<z.infer<Schema>, Name>;
  is(e: Envelope): e is Envelope<z.infer<Schema>>;
}

function makeEventDef<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
  options: EventOptions<z.infer<Schema>>,
): EventDef<Name, Schema> {
  const version = options.version ?? 1;
  const upcast = options.upcast ?? {};
  checkVersions(name, version, upcast);
  return {
    kind: "event",
    name,
    schema,
    version,
    upcast,
    ...(options.stream === undefined ? {} : { stream: options.stream }),
    create(payload) {
      return { type: name, payload: schema.parse(payload) };
    },
    is(e): e is Envelope<z.infer<Schema>> {
      return e.type === name;
    },
  };
}

function checkVersions(
  name: string,
  version: number,
  upcast: Record<number, Upcaster>,
): void {
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(
      `Event "${name}" has version ${version}; a version is an integer from 1.`,
    );
  }
  for (const key of Object.keys(upcast)) {
    const from = Number(key);
    if (!Number.isInteger(from) || from < 1 || from >= version) {
      throw new Error(
        `Event "${name}" has an upcaster from v${key}, but only v1 to v${version - 1} are older than its version ${version}.`,
      );
    }
  }
}

export const RESERVED_EVENT_PREFIX = "stelis.";

export function isReservedEventName(name: string): boolean {
  return name.startsWith(RESERVED_EVENT_PREFIX);
}

export function event<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
  options: EventOptions<z.infer<Schema>> = {},
): EventDef<Name, Schema> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Event name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Stelis system events.`,
    );
  }
  return makeEventDef(name, schema, options);
}

export function systemEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
  options: EventOptions<z.infer<Schema>> = {},
): EventDef<Name, Schema> {
  return makeEventDef(name, schema, options);
}

export interface UiEventDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> {
  readonly kind: "uiEvent";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.input<Schema>): { type: Name; payload: z.infer<Schema> };
}

/** An event folded only by the page that creates it; the log never holds one. */
export function uiEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): UiEventDef<Name, Schema> {
  return {
    kind: "uiEvent",
    name,
    schema,
    create(payload) {
      return { type: name, payload: schema.parse(payload) };
    },
  };
}

export function isUiEventDef(value: unknown): value is UiEventDef {
  const def = value as UiEventDef | undefined;
  return (
    def?.kind === "uiEvent" &&
    typeof def?.name === "string" &&
    typeof def?.create === "function" &&
    typeof def?.schema?.parse === "function"
  );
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

export function buildEventRegistry(
  events: Record<string, EventDef | UiEventDef>,
): EventRegistry {
  const registry: EventRegistry = new Map();
  const exportedAs = new Map<string, string>();
  for (const [key, def] of Object.entries(events)) {
    if ((def as { kind?: unknown } | undefined)?.kind === "command") {
      throw new Error(
        `Export "${key}" is a command definition; it belongs in \`commands\`, not \`events\`.`,
      );
    }
    if (isUiEventDef(def)) {
      continue;
    }
    if (!isEventDef(def)) {
      throw new Error(
        `Export "${key}" is not an event definition. Every value in the events ` +
          `record must come from event() or uiEvent(). Types may be exported freely.`,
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
