import type { z } from "zod";
import {
  type Envelope,
  type EventDef,
  isReservedEventName,
  type PendingEvent,
  RESERVED_EVENT_PREFIX,
} from "./event.js";
import { currentSender } from "../services/send-scope.js";

export interface PendingCommand<
  Payload = unknown,
  Name extends string = string,
  Result = Record<string, unknown>,
> {
  kind: "command";
  type: Name;
  payload: Payload;
  /** Types what the command's handler answers with; never set. */
  readonly "~result"?: Result;
}

export type Pending<Payload = unknown> =
  | PendingEvent<Payload>
  | PendingCommand<Payload>;

/**
 * Sends the command from the handler or process manager it is called in,
 * with that context's lineage, as its `sendCommand` would.
 */
export interface SendFromDefinition<Input, Payload, Result> {
  (payload: Input, options: { await: false }): Promise<Envelope<Payload>>;
  (payload: Input, options?: { await?: true }): Promise<CommandOutcome<Result>>;
}

export interface CommandDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
  Result extends z.ZodObject | undefined = z.ZodObject | undefined,
> {
  readonly kind: "command";
  readonly name: Name;
  readonly schema: Schema;
  /** What the command's handler returns; a return that does not parse fails the command. */
  readonly result?: Result;
  create(
    payload: z.input<Schema>,
  ): PendingCommand<z.infer<Schema>, Name, Answer<Result>>;
  send: SendFromDefinition<z.input<Schema>, z.infer<Schema>, Answer<Result>>;
  /** Sends the command as `send` does and answers with its result; throws the reason of one that is rejected or fails. */
  call(payload: z.input<Schema>): Promise<Answer<Result>>;
  is(e: Envelope): e is Envelope<z.infer<Schema>>;
}

/** The result a handler for `Def` returns, or any JSON object when the command declares none. */
export type CommandResult<Def extends CommandDef> = Def extends {
  result?: infer Result;
}
  ? Result extends z.ZodObject
    ? z.infer<Result>
    : Record<string, unknown>
  : Record<string, unknown>;

export interface CommandOptions<Result extends z.ZodObject | undefined> {
  result?: Result;
}

export type EntryDef = EventDef | CommandDef;

function makeCommandDef<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result>,
): CommandDef<Name, Schema, Result> {
  const create = (
    payload: z.input<Schema>,
  ): PendingCommand<z.infer<Schema>, Name, Answer<Result>> => ({
    kind: "command",
    type: name,
    payload: schema.parse(payload),
  });
  return {
    kind: "command",
    name,
    schema,
    ...(options.result === undefined ? {} : { result: options.result }),
    create,
    send: ((payload: z.input<Schema>, sendOptions?: { await?: boolean }) => {
      const send = currentSender(name);
      return sendOptions?.await === false
        ? send(create(payload), { await: false })
        : send(create(payload));
    }) as CommandDef<Name, Schema, Result>["send"],
    async call(payload) {
      const outcome = await currentSender(name)(create(payload));
      if (outcome.status !== "done") {
        throw new Error(outcome.reason ?? `${name} is ${outcome.status}.`);
      }
      return (outcome.result ?? {}) as Answer<Result>;
    },
    is(e): e is Envelope<z.infer<Schema>> {
      return e.type === name;
    },
  };
}

/**
 * A command definition. `result` declares what its handler returns:
 *
 * ```ts
 * const AddTodo = command("AddTodo", z.object({ text: z.string() }), {
 *   result: z.object({ todoId: z.uuid() }),
 * });
 * ```
 */
export function command<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined = undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result> = {},
): CommandDef<Name, Schema, Result> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Command name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Stelis.`,
    );
  }
  return makeCommandDef(name, schema, options);
}

export function systemCommand<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined = undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result> = {},
): CommandDef<Name, Schema, Result> {
  return makeCommandDef(name, schema, options);
}

export interface UiCommandDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> {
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

export interface PendingQuery<
  Input = unknown,
  Result = Record<string, unknown>,
  Name extends string = string,
> {
  kind: "query";
  type: Name;
  payload: Input;
  /** Types what the query answers with; never set. */
  readonly "~result"?: Result;
}

export interface QueryDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
  Result extends z.ZodObject | undefined = z.ZodObject | undefined,
> {
  readonly kind: "query";
  readonly name: Name;
  readonly schema: Schema;
  /** What the query's handler returns; a return that does not parse fails the query. */
  readonly result?: Result;
  create(
    input: z.input<Schema>,
  ): PendingQuery<z.infer<Schema>, Answer<Result>, Name>;
}

type Answer<Result> = Result extends z.ZodObject
  ? z.infer<Result>
  : Record<string, unknown>;

/** What a query answers with, or any JSON object when it declares no result. */
export type QueryResult<Def extends QueryDef> = Def extends {
  result?: infer Result;
}
  ? Answer<Result>
  : Record<string, unknown>;

/**
 * A read answered by its handler and never appended to the log. Its input
 * travels in a URL:
 *
 * ```ts
 * const ReadCalendar = query("ReadCalendar", z.object({ from: Day, to: Day }), {
 *   result: z.object({ events: z.array(CalendarEvent) }),
 * });
 * ```
 */
export function query<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined = undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result> = {},
): QueryDef<Name, Schema, Result> {
  if (isReservedEventName(name)) {
    throw new Error(
      `Query name "${name}" is reserved: the "${RESERVED_EVENT_PREFIX}" namespace belongs to Stelis.`,
    );
  }
  return makeQueryDef(name, schema, options);
}

export function systemQuery<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined = undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result> = {},
): QueryDef<Name, Schema, Result> {
  return makeQueryDef(name, schema, options);
}

function makeQueryDef<
  Name extends string,
  Schema extends z.ZodType,
  Result extends z.ZodObject | undefined,
>(
  name: Name,
  schema: Schema,
  options: CommandOptions<Result>,
): QueryDef<Name, Schema, Result> {
  return {
    kind: "query",
    name,
    schema,
    ...(options.result === undefined ? {} : { result: options.result }),
    create(input) {
      return { kind: "query", type: name, payload: schema.parse(input) };
    },
  };
}

export function isQueryDef(value: unknown): value is QueryDef {
  const def = value as QueryDef | undefined;
  return (
    def?.kind === "query" &&
    typeof def?.name === "string" &&
    typeof def?.create === "function" &&
    typeof def?.schema?.parse === "function"
  );
}

export type CommandRegistry = Map<string, CommandDef>;
export type QueryRegistry = Map<string, QueryDef>;

export type CommandRecord = Record<
  string,
  CommandDef | UiCommandDef | QueryDef
>;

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

export function buildCommandRegistry(commands: CommandRecord): CommandRegistry {
  const registry: CommandRegistry = new Map();
  const exportedAs = new Map<string, string>();
  for (const [key, def] of Object.entries(commands)) {
    if (isUiCommandDef(def)) {
      continue;
    }
    if (!isCommandDef(def) && !isQueryDef(def)) {
      throw new Error(
        `Export "${key}" is not a command definition. Every value in the commands ` +
          `record must come from command(), uiCommand() or query(). Types may be exported freely.`,
      );
    }
    const first = exportedAs.get(def.name);
    if (first !== undefined) {
      throw new Error(
        `Duplicate command name "${def.name}": exported as both "${first}" and "${key}".`,
      );
    }
    exportedAs.set(def.name, key);
    if (isCommandDef(def)) {
      registry.set(def.name, def);
    }
  }
  return registry;
}

export function buildQueryRegistry(commands: CommandRecord): QueryRegistry {
  return new Map(
    Object.values(commands)
      .filter(isQueryDef)
      .map((def) => [def.name, def]),
  );
}

/** A command in the log, and whether a handler takes it; one nothing takes never ends. */
export interface CommandReceipt {
  command: Envelope;
  handled: boolean;
}

export interface CommandOutcome<Result = Record<string, unknown>> {
  command: Envelope;
  status: "done" | "rejected" | "failed" | "pending";
  caused: Envelope[];
  result?: Result;
  reason?: string;
  /** Set on a `pending` outcome while no machine has claimed the command. */
  waiting?: true;
}

export function commandReply(
  commandId: string,
  outcome: CommandOutcome,
): { commandId: string } & Omit<CommandOutcome, "command"> {
  const reply: { commandId: string; command?: Envelope } & Omit<
    CommandOutcome,
    "command"
  > = {
    commandId,
    ...outcome,
  };
  delete reply.command;
  return reply;
}
