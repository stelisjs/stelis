// The command contract: a request for exactly one handler to act, recorded in
// the same log as events under `kind: "command"`.

import type { z } from "zod";
import {
  type Envelope,
  type EventDef,
  isReservedEventName,
  type PendingEvent,
  RESERVED_EVENT_PREFIX,
} from "./event.js";

export interface PendingCommand<Payload = unknown> {
  kind: "command";
  type: string;
  payload: Payload;
}

export type Pending<Payload = unknown> = PendingEvent<Payload> | PendingCommand<Payload>;

export interface CommandDef<Name extends string = string, Schema extends z.ZodType = z.ZodType> {
  readonly kind: "command";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.input<Schema>): PendingCommand<z.infer<Schema>>;
  is(e: Envelope): e is Envelope<z.infer<Schema>>;
}

// An event or command definition: what a handler, workflow or saved trigger reacts to.
export type EntryDef = EventDef | CommandDef;

function makeCommandDef<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): CommandDef<Name, Schema> {
  return {
    kind: "command",
    name,
    schema,
    create(payload) {
      return { kind: "command", type: name, payload: schema.parse(payload) };
    },
    is(e): e is Envelope<z.infer<Schema>> {
      return e.type === name;
    },
  };
}

export function command<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): CommandDef<Name, Schema> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Command name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Stelis.`,
    );
  }
  return makeCommandDef(name, schema);
}

// Bypasses the reserved-namespace guard. Not part of the public API: used only
// to define Stelis's own commands.
export function systemCommand<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): CommandDef<Name, Schema> {
  return makeCommandDef(name, schema);
}

export type CommandRegistry = Map<string, CommandDef>;

export function isCommandDef(value: unknown): value is CommandDef {
  const def = value as CommandDef | undefined;
  return (
    def?.kind === "command" &&
    typeof def?.name === "string" &&
    typeof def?.create === "function" &&
    typeof def?.is === "function" &&
    typeof def?.schema?.parse === "function"
  );
}

export function buildCommandRegistry(commands: Record<string, CommandDef>): CommandRegistry {
  const registry: CommandRegistry = new Map();
  const exportedAs = new Map<string, string>();
  for (const [key, def] of Object.entries(commands)) {
    if (!isCommandDef(def)) {
      throw new Error(
        `Export "${key}" is not a command definition. Every value in the commands ` +
          `record must come from command(). Types may be exported freely.`,
      );
    }
    const first = exportedAs.get(def.name);
    if (first !== undefined) {
      throw new Error(
        `Duplicate command name "${def.name}": exported as both "${first}" and "${key}".`,
      );
    }
    exportedAs.set(def.name, key);
    registry.set(def.name, def);
  }
  return registry;
}

// What `send(command, { await: true })` resolves with: the command, and what its
// handler had done by the time it returned.
export interface CommandOutcome {
  command: Envelope;
  // `done`: the handler returned. `rejected`: it threw before appending anything,
  // and `reason` is what `stelis.CommandRejected` recorded. `failed`: it threw
  // after appending. `pending`: not settled within the wait.
  status: "done" | "rejected" | "failed" | "pending";
  // Every envelope appended with the command as its causation, in log order.
  caused: Envelope[];
  // The handler's JSON return value, retained in memory with this outcome.
  result?: Record<string, unknown>;
  reason?: string;
}
