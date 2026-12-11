import { resolve } from "node:path";
import type { z } from "zod";
import {
  claudeToolName,
  defineBot as defineStelisBot,
  shellQuote,
  type BotAvatarId,
  type BotSession,
  type BotTool,
  type DynamicBotTemplateSpec,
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
  /** Each file goes to `--mcp-config`, before the ones of `agents.claude` in the config and the `.mcp.json` of the session's folder; a relative path is from the app's root. */
  mcpConfig?: string | readonly string[];
  /** Each goes to `--plugin-dir`, after the ones of `agents.claude` in the config; a relative path is from the app's root. */
  pluginDirs?: string | readonly string[];
  /** Claude Code settings with the hooks, relative to the app's root. */
  settings?: string;
  /** Claude Code tools the session may use besides the Stelis ones and the ones of `agents.claude` in the config. */
  allowedTools?:
    | readonly string[]
    | ((session: BotSession) => readonly string[]);
}

type ClaudeCliSpec = Pick<
  ClaudeBotSpec,
  "mcpConfig" | "pluginDirs" | "settings" | "allowedTools"
>;

export interface ClaudeBotTemplateSpec<
  Extra extends z.ZodRawShape = {},
> extends ClaudeCliSpec {
  name: string;
  /** What the chat's form picks first; without it, the person making the bot picks one. */
  model?: SessionModel;
  /** What the chat's form picks first; without it, the person making the bot picks one. */
  effort?: SessionEffort;
  /** Commands and queries, or the names of ones in the config's `mcp.tools`. */
  tools: readonly (BotTool | string)[];
  /** The profile the chat's form starts with. */
  prompt?: string;
  /** Fields the chat's form asks for after the model and the effort. */
  configurable?: Extra;
  folder?: DynamicBotTemplateSpec<ClaudeConfigurable & Extra>["folder"];
}

type ClaudeConfigurable = {
  model: typeof SessionModel | z.ZodDefault<typeof SessionModel>;
  effort: typeof SessionEffort | z.ZodDefault<typeof SessionEffort>;
};

interface ClaudeConfig {
  model: SessionModel;
  effort: SessionEffort;
}

const STELIS_TOOLS = [
  "mcp__stelis__sendMessage",
  "mcp__stelis__getMessage",
  "mcp__stelis__getMessages",
  "mcp__stelis__finishStage",
  "mcp__stelis__answerStage",
  "mcp__stelis__writeProfile",
  "mcp__stelis__listTriggers",
  "mcp__stelis__setTrigger",
  "mcp__stelis__removeTrigger",
];

const appFile = (path: string) => shellQuote(resolve(process.cwd(), path));

function resumeOrStart({ resume, runId }: BotSession) {
  return resume === undefined ? `--session-id ${runId}` : `--resume ${resume}`;
}

function claudeCli({
  mcpConfig = ".mcp.json",
  settings = ".claude/bot-hooks.json",
  allowedTools = [],
  pluginDirs = [],
}: ClaudeCliSpec) {
  const mcpConfigs = (
    typeof mcpConfig === "string" ? [mcpConfig] : mcpConfig
  ).map(appFile);
  const mcpConfigsIn = ({ agent, folderMcp }: BotSession) =>
    [
      ...mcpConfigs,
      ...(agent?.mcpConfig ?? []).map(shellQuote),
      ...(folderMcp === undefined ? [] : [shellQuote(folderMcp.config)]),
    ].join(" ");
  const ownPluginDirs = (
    typeof pluginDirs === "string" ? [pluginDirs] : pluginDirs
  ).map(appFile);
  const pluginFlagsIn = ({ agent }: BotSession) =>
    [...(agent?.pluginDirs ?? []).map(shellQuote), ...ownPluginDirs].map(
      (dir) => `--plugin-dir ${dir}`,
    );
  const allowedIn = (session: BotSession) => [
    ...(session.agent?.allowedTools ?? []),
    ...(session.folderMcp?.allowedTools ?? []),
    ...(typeof allowedTools === "function"
      ? allowedTools(session)
      : allowedTools),
    ...STELIS_TOOLS,
    ...session.mcpTools.map((tool) => claudeToolName("stelis", tool.name)),
  ];
  return {
    newSession: (session: BotSession, config: ClaudeConfig) =>
      [
        `claude --model ${config.model} --effort ${config.effort}`,
        `--mcp-config ${mcpConfigsIn(session)} --strict-mcp-config`,
        ...pluginFlagsIn(session),
        `--allowedTools ${shellQuote(allowedIn(session).join(","))} --permission-mode dontAsk`,
        `--settings ${appFile(settings)}`,
        resumeOrStart(session),
        shellQuote(session.prompt),
      ].join(" "),
    reopenTerminal: (session: BotSession, config: ClaudeConfig) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
  };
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
  ...cli
}: ClaudeBotSpec) {
  return defineStelisBot({
    id,
    name,
    ...(description === undefined ? {} : { description }),
    ...(avatar === undefined ? {} : { avatar }),
    instructions,
    configurable: {
      model: SessionModel.default(model).meta({ title: "Model" }),
      effort: SessionEffort.default(effort).meta({ title: "Effort" }),
    },
    ...claudeCli(cli),
    mcpTools: tools,
    agent: "claude",
  });
}

/**
 * A template for `dynamicBotTemplates` whose bots, made in the chat, run Claude Code as a {@link defineBot} bot does:
 *
 * ```ts
 * export const claude = defineBotTemplate({
 *   name: "claude",
 *   tools: [PostToFeed.name],
 * });
 * ```
 */
export function defineBotTemplate<Extra extends z.ZodRawShape = {}>({
  name,
  model,
  effort,
  tools,
  prompt,
  configurable: extra,
  folder,
  ...cli
}: ClaudeBotTemplateSpec<Extra>) {
  for (const field of ["model", "effort"]) {
    if (extra !== undefined && field in extra) {
      throw new TypeError(
        `Bot "${name}" configurable cannot have "${field}": the template asks for it itself.`,
      );
    }
  }
  const configurable = {
    model: (model === undefined
      ? SessionModel
      : SessionModel.default(model)
    ).meta({ title: "Model" }),
    effort: (effort === undefined
      ? SessionEffort
      : SessionEffort.default(effort)
    ).meta({ title: "Effort" }),
    ...extra,
  } as ClaudeConfigurable & Extra;
  return {
    name,
    configurable,
    ...(prompt === undefined ? {} : { prompt }),
    ...claudeCli(cli),
    mcpTools: tools,
    agent: "claude",
    ...(folder === undefined ? {} : { folder }),
  } as DynamicBotTemplateSpec<ClaudeConfigurable & Extra>;
}
