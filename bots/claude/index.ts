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
  /** Each file goes to `--mcp-config`, next to the ones of `agents.claude` in the config; a relative path is from the app's root. */
  mcpConfig?: string | readonly string[];
  /** Where a session runs when its thread has no directory; without it, the `cwd` of `agents.claude` in the config. */
  cwd?: string;
  /** Each goes to `--plugin-dir`, after the ones of `agents.claude` in the config; a relative path is from the app's root. */
  pluginDirs?: string | readonly string[];
  /** Claude Code settings with the hooks, relative to the app's root. */
  settings?: string;
  /** Claude Code tools the session may use besides the Stelis ones and the ones of `agents.claude` in the config. */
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
  pluginDirs = [],
}: ClaudeBotSpec) {
  const mcpConfigs = (
    typeof mcpConfig === "string" ? [mcpConfig] : mcpConfig
  ).map(appFile);
  const mcpConfigsIn = ({ agent }: BotSession) =>
    [...mcpConfigs, ...(agent?.mcpConfig ?? []).map(shellQuote)].join(" ");
  const ownPluginDirs = (
    typeof pluginDirs === "string" ? [pluginDirs] : pluginDirs
  ).map(appFile);
  const pluginFlagsIn = ({ agent }: BotSession) =>
    [...(agent?.pluginDirs ?? []).map(shellQuote), ...ownPluginDirs].map(
      (dir) => `--plugin-dir ${dir}`,
    );
  const configurable = {
    model: SessionModel.default(model).meta({ title: "Model" }),
    effort: SessionEffort.default(effort).meta({ title: "Effort" }),
  };
  const allowedIn = (session: BotSession) => [
    ...(session.agent?.allowedTools ?? []),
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
      `--mcp-config ${mcpConfigsIn(session)} --strict-mcp-config`,
      ...pluginFlagsIn(session),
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
    agent: "claude",
    ...(cwd === undefined ? {} : { cwd }),
  });
}
