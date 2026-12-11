import { z } from "zod";
import type { Attachment, BotAttachment } from "./attachment.js";
import type { BotAvatarId } from "./bot-avatars.js";
import type {
  AgentsConfig,
  ClaudeAgentConfig,
} from "../../config/definitions/agents.js";
import type { FolderMcp } from "../../sessions/definitions/session.js";
import type {
  CommandDef,
  QueryDef,
} from "../../eventsourcing/definitions/command.js";

export const USER_AUTHOR = "user";
export const SYSTEM_AUTHOR = "system";

export interface ChannelMessage {
  messageId: string;
  channelId: string;
  /** The message this one replies to. */
  replyTo?: string;
  /** `"user"`, `"system"` or the id of the bot that wrote it. */
  authorId: string;
  /** The ids of the bots the message notifies by name. */
  mentions: string[];
  content: string;
  notice?: "session-finished";
  /** A bot's message that reports the work it was asked for as finished. */
  done?: true;
  /** What a system message says, as data an app reads in place of the text. */
  data?: Record<string, unknown>;
  runId?: string;
  at: string;
  attachments?: Attachment[];
}

export type BotChannelMessage = Omit<ChannelMessage, "attachments"> & {
  attachments?: BotAttachment[];
};

export interface BotSession {
  prompt: string;
  runId: string;
  /** The session this one continues. Absent when it starts one. */
  resume?: string;
  /** The directory of the conversation or of the workflow run, or the agent's. Absent when the session runs in the project directory. */
  cwd?: string;
  /** Absent when the session works on a stage of a workflow. */
  channelId?: string;
  /** The tools the session can call: the bot's, or the channel's in their place. */
  mcpTools: readonly BotTool[];
  /** What the config's `agents` says for the bot's agent, its paths absolute. */
  agent?: ClaudeAgentConfig;
  /** The servers of the `.mcp.json` in `cwd`, for a bot with an agent. */
  folderMcp?: FolderMcp;
}

export type BotConfig<Shape extends z.ZodRawShape> = 0 extends 1 & Shape
  ? any
  : z.output<z.ZodObject<Shape>>;

export type BotCli<Config = BotConfig<{}>> =
  | string
  | ((session: BotSession, config: Config) => string);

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

export const DEFAULT_MAX_TURNS = 20;

export interface BotSpec<Shape extends z.ZodRawShape = {}> {
  id: string;
  name: string;
  /** What the bot does, in a few words, for the people it talks to. */
  description?: string;
  /** The face the chat draws for the bot. Defaults to one picked from its ID. */
  avatar?: BotAvatarId;
  /** At the top of every new session's prompt, unless a channel replaces them. */
  instructions?: string;
  /** Settings the chat lets users override; every field needs a default. */
  configurable?: Shape;
  /** How many sessions continue one conversation before the next starts a new one. */
  maxTurns?: number;
  newSession: BotCli<BotConfig<Shape>>;
  reopenTerminal?: BotCli<BotConfig<Shape>>;
  mcpTools?: readonly BotTool[];
  /** The agent the bot's sessions run, whose entry in the config's `agents` they start with. */
  agent?: keyof AgentsConfig;
}

export interface BotDef<Shape extends z.ZodRawShape = any> extends Readonly<
  BotSpec<Shape>
> {
  readonly configurable: Shape;
  readonly config: BotConfig<Shape>;
  readonly maxTurns: number;
  readonly mcpTools: readonly BotTool[];
}

export function defineBot<Shape extends z.ZodRawShape = {}>(
  spec: BotSpec<Shape>,
): BotDef<Shape> {
  if (typeof spec.id !== "string" || spec.id.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty ID.");
  }
  if (spec.id === USER_AUTHOR || spec.id === SYSTEM_AUTHOR) {
    throw new TypeError(
      `A bot cannot have the ID "${spec.id}": it names a message's author.`,
    );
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
    ...(spec.description === undefined
      ? {}
      : { description: spec.description }),
    ...(spec.avatar === undefined ? {} : { avatar: spec.avatar }),
    ...(spec.instructions === undefined
      ? {}
      : { instructions: spec.instructions }),
    configurable,
    config: config.data as BotConfig<Shape>,
    maxTurns: spec.maxTurns ?? DEFAULT_MAX_TURNS,
    newSession: spec.newSession,
    reopenTerminal: spec.reopenTerminal,
    mcpTools: spec.mcpTools ?? [],
    ...(spec.agent === undefined ? {} : { agent: spec.agent }),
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

export function validateBotSpec(
  spec: Omit<BotSpec<any>, "id" | "mcpTools">,
): void {
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty name.");
  }
  for (const key of ["newSession", "reopenTerminal"] as const) {
    if (key !== "newSession" && spec[key] === undefined) {
      continue;
    }
    if (typeof spec[key] !== "string" && typeof spec[key] !== "function") {
      throw new TypeError(
        `Bot "${spec.name}" needs a \`${key}\`: a string or a function.`,
      );
    }
  }
  if (
    spec.instructions !== undefined &&
    typeof spec.instructions !== "string"
  ) {
    throw new TypeError(`Bot "${spec.name}" instructions must be a string.`);
  }
  if (
    spec.maxTurns !== undefined &&
    (!Number.isInteger(spec.maxTurns) || spec.maxTurns < 1)
  ) {
    throw new TypeError(
      `Bot "${spec.name}" maxTurns must be a positive integer.`,
    );
  }
}

/** The bots in `botIds` that `content` names as `@botId`. */
export function parseMentions(
  content: string,
  botIds: Iterable<string>,
): string[] {
  return [...new Set(botIds)].filter((id) =>
    new RegExp(`(^|[^\\w@])@${escapeRegExp(id)}(?![\\w-])`).test(content),
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

/**
 * The name Claude Code gives a tool of an MCP server, as `--allowedTools` and
 * a settings file's `permissions.allow` must spell it: Claude Code turns each
 * character outside `[a-zA-Z0-9_-]`, such as the dot of `catalogue.Query`, into `_`.
 */
export function claudeToolName(server: string, name: string): string {
  return `${claudeServerTools(server)}__${claudeSafe(name)}`;
}

export function claudeServerTools(server: string): string {
  return `mcp__${claudeSafe(server)}`;
}

const claudeSafe = (part: string) => part.replace(/[^a-zA-Z0-9_-]/g, "_");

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
