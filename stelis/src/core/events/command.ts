import type { z } from "zod";
import {
  type Envelope,
  type EventDef,
  isReservedEventName,
  type PendingEvent,
  RESERVED_EVENT_PREFIX,
} from "./event.js";

export interface PendingCommand<Payload = unknown, Name extends string = string> {
  kind: "command";
  type: Name;
  payload: Payload;
}

export type Pending<Payload = unknown> = PendingEvent<Payload> | PendingCommand<Payload>;

export interface CommandDef<Name extends string = string, Schema extends z.ZodType = z.ZodType> {
  readonly kind: "command";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.input<Schema>): PendingCommand<z.infer<Schema>, Name>;
  is(e: Envelope): e is Envelope<z.infer<Schema>>;
}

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

export function systemCommand<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): CommandDef<Name, Schema> {
  return makeCommandDef(name, schema);
}

export interface UiCommandDef<Name extends string = string, Schema extends z.ZodType = z.ZodType> {
  readonly kind: "uiCommand";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.input<Schema>): PendingCommand<z.infer<Schema>, Name>;
}

/** A command handled by the page that dispatches it; the server never receives one. */
export function uiCommand<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): UiCommandDef<Name, Schema> {
  return {
    kind: "uiCommand",
    name,
    schema,
    create(payload) {
      return { kind: "command", type: name, payload: schema.parse(payload) };
    },
  };
}

export function isUiCommandDef(value: unknown): value is UiCommandDef {
  const def = value as UiCommandDef | undefined;
  return (
    def?.kind === "uiCommand" &&
    typeof def?.name === "string" &&
    typeof def?.create === "function" &&
    typeof def?.schema?.parse === "function"
  );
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

export function buildCommandRegistry(
  commands: Record<string, CommandDef | UiCommandDef>,
): CommandRegistry {
  const registry: CommandRegistry = new Map();
  const exportedAs = new Map<string, string>();
  for (const [key, def] of Object.entries(commands)) {
    if (isUiCommandDef(def)) continue;
    if (!isCommandDef(def)) {
      throw new Error(
        `Export "${key}" is not a command definition. Every value in the commands ` +
          `record must come from command() or uiCommand(). Types may be exported freely.`,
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

export interface CommandOutcome {
  command: Envelope;
  status: "done" | "rejected" | "failed" | "pending";
  caused: Envelope[];
  result?: Record<string, unknown>;
  reason?: string;
}

export function commandReply(
  commandId: string,
  outcome: CommandOutcome,
): { commandId: string } & Omit<CommandOutcome, "command"> {
  const reply: { commandId: string; command?: Envelope } & Omit<CommandOutcome, "command"> = {
    commandId,
    ...outcome,
  };
  delete reply.command;
  return reply;
}
