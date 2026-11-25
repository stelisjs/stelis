import { z } from "zod";
import type { Attachment, BotAttachment } from "./attachment.js";
import type {
  CommandDef,
  QueryDef,
} from "../../eventsourcing/definitions/command.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";

export interface ChatMessage {
  messageId: string;
  chatId: string;
  threadId?: string;
  from: "user" | "bot" | "system";
  content: string;
  notice?: "session-finished";
  /** What a system message says, as data an app reads in place of the text. */
  data?: Record<string, unknown>;
  runId?: string;
  at: string;
  attachments?: Attachment[];
}

export type BotChatMessage = Omit<ChatMessage, "attachments"> & {
  attachments?: BotAttachment[];
};

export interface BotSessionContext {
  chatId: string;
  runId: string;
  botName: string;
  stelisUrl: string;
  message: BotChatMessage;
  /** Set when the session answers a thread. */
  thread?: BotThread;
  /** The directory the session runs in. Absent when it runs in the project directory. */
  cwd?: string;
  /** The run whose agent conversation this session continues. Absent when it starts one. */
  resume?: string;
  history(): Promise<BotChatMessage[]>;
  getPendingMessages(): BotChatMessage[];
  getMessages(options: { withinMs: number }): BotChatMessage[];
}

export interface BotThread {
  root: BotChatMessage;
}

/** What a bot's `cwd` function sees: the session before its directory and conversation are chosen. */
export interface BotCwdContext extends Omit<
  BotSessionContext,
  "cwd" | "resume"
> {
  getState: GetState;
}

export interface BotSession extends BotSessionContext {
  prompt: string;
}

type MaybePromise<T> = T | PromiseLike<T>;

export type ResolvedBotState<State> = {
  [Key in keyof State]: Awaited<
    State[Key] extends () => infer Value ? Value : State[Key]
  >;
};

export type BotConfig<Shape extends z.ZodRawShape> = 0 extends 1 & Shape
  ? any
  : z.output<z.ZodObject<Shape>>;

export type BotCli<State = Record<string, unknown>, Config = BotConfig<{}>> =
  | string
  | ((session: BotSession, state: State, config: Config) => string);

export type BotTool = CommandDef | QueryDef;

export interface ToolOptions {
  /** `false` answers with the command's receipt instead of waiting for its handler. */
  await?: boolean;
}

const TOOL_DEF = Symbol.for("stelis.toolDef");

/**
 * Lists a command as a bot tool with options, such as answering with its receipt:
 *
 * ```ts
 * mcpTools: [CreateIssue, tool(StartSession, { await: false })]
 * ```
 */
export function tool<Def extends CommandDef>(
  def: Def,
  options: ToolOptions,
): Def & ToolOptions {
  return { ...def, ...options, [TOOL_DEF]: def };
}

export function toolDef(listed: BotTool): CommandDef | QueryDef {
  return (listed as { [TOOL_DEF]?: CommandDef })[TOOL_DEF] ?? listed;
}

export const awaitsTool = (listed: BotTool): boolean =>
  (listed as ToolOptions).await !== false;

export interface BotSpec<
  State extends Record<string, unknown> = Record<string, unknown>,
  Shape extends z.ZodRawShape = {},
> {
  id: string;
  name: string;
  /** Settings the chat lets users override; every field needs a default. */
  configurable?: Shape;
  state?: (
    session: BotSessionContext,
    config: BotConfig<Shape>,
  ) => MaybePromise<State>;
  newSessionPrompt?:
    | string
    | ((state: ResolvedBotState<State>, config: BotConfig<Shape>) => string);
  /** A session continues the agent conversation of an earlier one only when both run in the same directory. */
  cwd?:
    | string
    | ((
        session: BotCwdContext,
        config: BotConfig<Shape>,
      ) => MaybePromise<string | undefined>);
  newSession: BotCli<ResolvedBotState<State>, BotConfig<Shape>>;
  reopenTerminal?: BotCli<ResolvedBotState<State>, BotConfig<Shape>>;
  mcpTools?: readonly BotTool[];
  /** Answers the top-level messages from one agent conversation, as a thread is, until `stelis.ResetChatSession`. */
  continuesRootChat?: boolean;
}

export interface BotDef<
  State extends Record<string, unknown> = any,
  Shape extends z.ZodRawShape = any,
> extends Readonly<BotSpec<State, Shape>> {
  readonly configurable: Shape;
  readonly config: BotConfig<Shape>;
  readonly mcpTools: readonly BotTool[];
}

export function defineBot<
  State extends Record<string, unknown> = Record<string, never>,
  Shape extends z.ZodRawShape = {},
>(spec: BotSpec<State, Shape>): BotDef<State, Shape> {
  if (typeof spec.id !== "string" || spec.id.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty ID.");
  }
  validateBotSpec(spec);
  const configurable = spec.configurable ?? ({} as Shape);
  validateConfigurable(spec.name, configurable);
  const config = z.strictObject(configurable).safeParse({});
  if (!config.success) {
    const fields = [
      ...new Set(config.error.issues.map((issue) => issue.path.join("."))),
    ];
    throw new TypeError(
      `Bot "${spec.name}" configurable fields need defaults: ${fields.join(", ")}.`,
    );
  }
  return {
    id: spec.id,
    name: spec.name,
    configurable,
    config: config.data as BotConfig<Shape>,
    state: spec.state,
    newSessionPrompt: spec.newSessionPrompt,
    cwd: spec.cwd,
    newSession: spec.newSession,
    reopenTerminal: spec.reopenTerminal,
    mcpTools: spec.mcpTools ?? [],
    continuesRootChat: spec.continuesRootChat,
  };
}

export function validateConfigurable(
  name: string,
  configurable: unknown,
): void {
  if (
    configurable === null ||
    typeof configurable !== "object" ||
    Array.isArray(configurable) ||
    Object.values(configurable).some((schema) => !(schema instanceof z.ZodType))
  ) {
    throw new TypeError(
      `Bot "${name}" configurable must be a map of Zod schemas.`,
    );
  }
}

export function configureBot(
  bot: BotDef,
  settings: { config: Record<string, unknown> },
): BotDef {
  return {
    ...bot,
    config: z.strictObject(bot.configurable).parse(settings.config),
  };
}

export function validateBotSpec<State extends Record<string, unknown>>(
  spec: Omit<BotSpec<State, any>, "id">,
): void {
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty name.");
  }
  for (const key of [
    "newSession",
    "newSessionPrompt",
    "reopenTerminal",
  ] as const) {
    if (key !== "newSession" && spec[key] === undefined) {
      continue;
    }
    if (typeof spec[key] !== "string" && typeof spec[key] !== "function") {
      throw new TypeError(
        `Bot "${spec.name}" needs a \`${key}\`: a string or a function.`,
      );
    }
  }
  if (spec.state !== undefined && typeof spec.state !== "function") {
    throw new TypeError(`Bot "${spec.name}" state must be a function.`);
  }
  if (
    spec.cwd !== undefined &&
    typeof spec.cwd !== "string" &&
    typeof spec.cwd !== "function"
  ) {
    throw new TypeError(
      `Bot "${spec.name}" cwd must be a string or a function.`,
    );
  }
}

export async function resolveBotState<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  session: BotSessionContext,
): Promise<ResolvedBotState<State>> {
  const state = (await bot.state?.(session, bot.config)) ?? {};
  const entries = await Promise.all(
    Object.entries(state).map(async ([key, value]) => [
      key,
      await (typeof value === "function" ? value() : value),
    ]),
  );
  return Object.fromEntries(entries) as ResolvedBotState<State>;
}

export function botMessages<T extends ChatMessage>(
  messages: readonly T[],
): T[] {
  return Object.defineProperty([...messages], "toString", {
    value(this: ChatMessage[]) {
      return JSON.stringify(
        this.map(({ messageId, from, content, attachments }) => ({
          messageId,
          from,
          content,
          attachments,
        })),
      );
    },
  });
}

export function recentBotMessages(
  history: readonly ChatMessage[],
  messages: readonly ChatMessage[],
  withinMs: number,
  sessionStartMs: number,
): ChatMessage[] {
  if (!Number.isFinite(withinMs) || withinMs < 0) {
    throw new TypeError(
      "Chat history withinMs must be a finite, non-negative number.",
    );
  }
  const first = history.findIndex(
    (message) => message.messageId === messages[0]?.messageId,
  );
  const earlier = (first < 0 ? history : history.slice(0, first)).filter(
    (message) => {
      const at = Date.parse(message.at);
      return at >= sessionStartMs - withinMs && at <= sessionStartMs;
    },
  );
  return [...earlier, ...messages];
}

export const BOT_ORIGIN_PREFIX = "bot:";

export function botOrigin(name: string): string {
  return `${BOT_ORIGIN_PREFIX}${name}`;
}

export function isBotDef(value: unknown): value is BotDef {
  const def = value as BotDef | undefined;
  return (
    typeof def?.id === "string" &&
    def.id.trim().length > 0 &&
    typeof def.name === "string" &&
    (typeof def.newSession === "string" ||
      typeof def.newSession === "function") &&
    Array.isArray(def.mcpTools)
  );
}

export function toolName(tool: BotTool): string {
  return tool.name;
}

/** A resumed conversation already holds the instructions, so it gets only the new messages. MCP supplies session context, descriptions and schemas. */
export function renderBotPrompt<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  _chatId: string,
  _runId: string,
  state: ResolvedBotState<State>,
  {
    thread,
    resume,
    messages = [],
  }: Pick<BotSessionContext, "thread" | "resume"> & {
    messages?: readonly BotChatMessage[];
  } = {},
): string {
  if (resume !== undefined) {
    return messages
      .flatMap(({ content, attachments }) => [
        content,
        ...(attachments?.length
          ? [`Attachments: ${JSON.stringify(attachments)}`]
          : []),
      ])
      .filter((part) => part !== "")
      .join("\n\n");
  }
  const parts: string[] = [];
  const source = bot.newSessionPrompt;
  const prompt =
    typeof source === "function" ? source(state, bot.config) : source;
  if (prompt !== undefined && prompt.trim() !== "") {
    parts.push(prompt.trim());
  }

  parts.push(
    [
      `You are the bot "${bot.name}" in Stelis.`,
      "Send all user-facing replies with `stelis_say`.",
      "Use `stelis_chat_history` when you need more context.",
      "Attachments include a local `path` to read with your own file tools and a `url` that serves the file; use the `url` wherever the file needs a link.",
    ].join("\n"),
  );

  if (thread !== undefined) {
    parts.push(
      [
        "You are answering in a thread. `stelis_say` replies in it.",
        `Pass \`thread: "${thread.root.messageId}"\` to \`stelis_chat_history\` to read the thread. Without it you read the chat above the thread.`,
        `The thread is under this message from the ${thread.root.from}:\n${thread.root.content}`,
      ].join("\n"),
    );
  }

  return parts.join("\n\n");
}

export function parseToolInput(
  tool: BotTool,
  input: unknown,
):
  | { success: true; data: unknown }
  | { success: false; issues: z.core.$ZodIssue[] } {
  const parsed = tool.schema.safeParse(input);
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues };
}
