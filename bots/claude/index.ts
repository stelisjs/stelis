import { resolve } from "node:path";
import {
  defineBot as defineStelisBot,
  shellQuote,
  type BotAvatarId,
  type BotConfig,
  type BotSession,
  type BotTool,
} from "stelisjs";
import { SessionEffort, SessionModel } from "stelisjs/events";

export interface ClaudeBotSpec {
  id: string;
  name: string;
  /** What the bot does, in a few words, for the people it talks to. */
  description?: string;
  /** The face the chat draws for the bot. */
  avatar?: BotAvatarId;
  model: SessionModel;
  effort: SessionEffort;
  tools: readonly BotTool[];
  instructions: string;
  /** Each file goes to `--mcp-config`; a relative path is from the app's root. */
  mcpConfig?: string | readonly string[];
  /** Where a session runs when its thread or its workflow run has no directory. */
  cwd?: string;
  /** Each goes to `--plugin-dir`; a relative path is from the app's root. */
  plugins?: string | readonly string[];
  /** Claude Code settings with the hooks, relative to the app's root. */
  settings?: string;
  /** Claude Code tools the session may use besides the Stelis ones. */
  allowedTools?:
    | readonly string[]
    | ((session: BotSession) => readonly string[]);
}

const STELIS_TOOLS = [
  "mcp__stelis__sendMessage",
  "mcp__stelis__getMessage",
  "mcp__stelis__getMessages",
  "mcp__stelis__finishStage",
  "mcp__stelis__answerStage",
];

const appFile = (path: string) => shellQuote(resolve(process.cwd(), path));

function resumeOrStart({ resume, runId }: BotSession) {
  return resume === undefined ? `--session-id ${runId}` : `--resume ${resume}`;
}

/**
 * A bot whose sessions run Claude Code with the Stelis MCP tools allowed:
 *
 * ```ts
 * export const reviewer = defineBot({
 *   id: "reviewer",
 *   name: "Reviewer",
 *   model: "opus",
 *   effort: "high",
 *   tools: [GetIssue],
 *   instructions: "You review the diff of an issue.",
 * });
 * ```
 */
export function defineBot({
  id,
  name,
  description,
  avatar,
  model,
  effort,
  tools,
  instructions,
  mcpConfig = ".mcp.json",
  settings = ".claude/bot-hooks.json",
  allowedTools = [],
  cwd,
  plugins = [],
}: ClaudeBotSpec) {
  const mcpConfigs = (typeof mcpConfig === "string" ? [mcpConfig] : mcpConfig)
    .map(appFile)
    .join(" ");
  const pluginDirs = (typeof plugins === "string" ? [plugins] : plugins).map(
    (dir) => `--plugin-dir ${appFile(dir)}`,
  );
  const configurable = {
    model: SessionModel.default(model).meta({ title: "Model" }),
    effort: SessionEffort.default(effort).meta({ title: "Effort" }),
  };
  const allowedIn = (session: BotSession) => [
    ...(typeof allowedTools === "function"
      ? allowedTools(session)
      : allowedTools),
    ...STELIS_TOOLS,
    ...session.mcpTools.map((tool) => `mcp__stelis__${tool.name}`),
  ];
  const claude = (
    session: BotSession,
    config: BotConfig<typeof configurable>,
  ) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      `--mcp-config ${mcpConfigs} --strict-mcp-config`,
      ...pluginDirs,
      `--allowedTools ${shellQuote(allowedIn(session).join(","))} --permission-mode dontAsk`,
      `--settings ${appFile(settings)}`,
      resumeOrStart(session),
      shellQuote(session.prompt),
    ].join(" ");

  return defineStelisBot({
    id,
    name,
    ...(description === undefined ? {} : { description }),
    ...(avatar === undefined ? {} : { avatar }),
    instructions,
    configurable,
    newSession: claude,
    reopenTerminal: (session, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
    mcpTools: tools,
    ...(cwd === undefined ? {} : { cwd }),
  });
}
