import { resolve } from "node:path";
import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotTool,
} from "stelisjs";
import { SessionEffort, SessionModel } from "stelisjs/events";

interface ClaudeBot {
  id: string;
  name: string;
  model: SessionModel;
  effort: SessionEffort;
  tools: readonly BotTool[];
  instructions: string;
}

const projectFile = (path: string) =>
  shellQuote(resolve(import.meta.dirname, "..", path));

function resumeOrStart({ resume, runId }: BotSession) {
  return resume === undefined ? `--session-id ${runId}` : `--resume ${resume}`;
}

export function defineClaudeBot({
  id,
  name,
  model,
  effort,
  tools,
  instructions,
}: ClaudeBot) {
  const settings = {
    model: SessionModel.default(model).meta({ title: "Model" }),
    effort: SessionEffort.default(effort).meta({ title: "Effort" }),
  };
  const allowedIn = ({ cwd, mcpTools }: BotSession) => [
    "Agent(web-fetch)",
    "WebFetch",
    "WebSearch",
    "Bash(curl:*)",
    "mcp__stelis__sendMessage",
    "mcp__stelis__getMessage",
    "mcp__stelis__getMessages",
    ...mcpTools.map((tool) => `mcp__stelis__${tool.name}`),
    ...(cwd === undefined ? [] : ["Bash(git:*)"]),
  ];
  const claude = (session: BotSession, config: BotConfig<typeof settings>) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      `--mcp-config ${projectFile(".mcp.json")} --strict-mcp-config`,
      `--allowedTools ${shellQuote(allowedIn(session).join(","))} --permission-mode dontAsk`,
      `--settings ${projectFile(".claude/bot-hooks.json")}`,
      resumeOrStart(session),
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot({
    id,
    name,
    instructions,
    configurable: settings,
    newSession: claude,
    reopenTerminal: (session, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
    mcpTools: tools,
  });
}
