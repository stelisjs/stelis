// The feeder contract: what a feeder is handed to run against, and the origin
// everything it emits carries. The context is the only thing that differs between
// a feeder hosted by `orchid start` and the same file run standalone, so nothing
// here knows about a log or an HTTP server.

import type { Envelope, PendingEvent } from "../event-store/event.js";

export interface FeederReadOptions {
  types?: string[];
  fromPosition?: number;
}

// History access, so a feeder rebuilds internal state (a dedup seen-set, a
// counter) by folding the log rather than trusting process memory.
export interface FeederEvents {
  read(options?: FeederReadOptions): AsyncIterable<Envelope>;
}

export interface FeederContext {
  emit(pending: PendingEvent): Promise<Envelope>;
  events: FeederEvents;
  // Aborted on shutdown and after a crash, before the restart. A feeder must
  // leave its loops on it.
  signal: AbortSignal;
}

export interface FeederSpec {
  name: string;
  start(context: FeederContext): void | Promise<void>;
}

export interface FeederDef {
  readonly name: string;
  readonly start: (context: FeederContext) => void | Promise<void>;
}

/**
 * Defines a feeder: a name and the imperative loop that brings outside-world facts
 * onto the bus. Declared in `config.feeders` it is hosted by `orchid start`; the
 * same file runs standalone through `orchid feeder <path>`.
 */
export function defineFeeder(spec: FeederSpec): FeederDef {
  if (spec.name === "") {
    throw new Error("A feeder needs a name: it is what its origin and its health report say.");
  }
  return { name: spec.name, start: spec.start };
}

// Whether `value` is a defined feeder. Structural: the config loader and the
// standalone runner both take what a module or a config hands them.
export function isFeederDef(value: unknown): value is FeederDef {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as FeederDef).name === "string" &&
    typeof (value as FeederDef).start === "function"
  );
}

// The origin stamped on everything a feeder emits, whichever transport carried it.
export function feederOrigin(name: string): string {
  return `feeder:${name}`;
}
