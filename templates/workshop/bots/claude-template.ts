import {
  defineDynamicBotTemplate,
  shellQuote,
  type BotConfig,
  type BotSession,
} from "stelisjs";
import { z } from "zod";
import {
  CreateIssue,
  ReadDiff,
  ReadRepository,
  WriteIssue,
} from "../commands/commands.ts";
import { Model } from "../events/schema.ts";

export const TOOLS = [CreateIssue, WriteIssue, ReadRepository, ReadDiff];

const workshopTools = TOOLS.map((tool) => tool.name);
const toolOptions = ["Read", "Grep", "Glob", ...workshopTools] as [
  string,
  ...string[],
];
const sessionTools = ["stelis_get_run", "stelis_say", "stelis_chat_history"];

const configurable = {
  model: Model.default("sonnet").meta({ title: "Model" }),
  effort: z
    .enum(["low", "medium", "high", "xhigh", "max"])
    .default("medium")
    .meta({ title: "Effort" }),
  allowedTools: z
    .array(z.enum(toolOptions))
    .default(toolOptions)
    .meta({ title: "Allowed tools" }),
};

type Settings = BotConfig<typeof configurable>;

function allowedTools({ allowedTools }: Settings) {
  return [
    ...allowedTools.map((tool) =>
      workshopTools.some((name) => name === tool)
        ? `mcp__stelis__${tool}`
        : tool,
    ),
    ...sessionTools.map((tool) => `mcp__stelis__${tool}`),
  ].join(",");
}

function claude(config: Settings, session: BotSession, ...args: string[]) {
  return [
    `claude --model ${config.model} --effort ${config.effort}`,
    "--mcp-config .mcp.json --strict-mcp-config",
    `--allowedTools ${shellQuote(allowedTools(config))} --permission-mode dontAsk`,
    "--settings .claude/bot-hooks.json",
    ...args,
    shellQuote(session.prompt),
  ].join(" ");
}

export const claudeTemplate = defineDynamicBotTemplate({
  name: "claude",
  newSessionPrompt:
    "You help a developer plan work in a workshop that hands issues to coding agents. Create and describe issues with the workshop tools, and reply in the chat with `stelis_say`.\n\nRecent messages:\n{{recentMessages}}",
  configurable,
  state: (session) => ({
    pendingMessages: session.getPendingMessages(),
    recentMessages: session.getMessages({ withinMs: 5 * 60_000 }),
  }),
  newSession: (session, _state, config) => {
    const resume = session.thread?.resume;
    return claude(
      config,
      session,
      resume === undefined
        ? `--session-id ${session.runId}`
        : `--resume ${resume}`,
    );
  },
  reopenTerminal: (session, _state, { model, effort }) =>
    `claude --model ${model} --effort ${effort} --resume ${session.thread?.resume ?? session.runId}`,
  mcpTools: TOOLS,
});
