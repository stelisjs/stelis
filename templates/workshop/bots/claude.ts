import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotTool,
} from "stelisjs";
import { Effort, Model } from "../events/schema.ts";

interface ClaudeBot {
  id: string;
  name: string;
  model: Model;
  effort: Effort;
  tools: readonly BotTool[];
  instructions: string;
}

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
    model: Model.default(model).meta({ title: "Model" }),
    effort: Effort.default(effort).meta({ title: "Effort" }),
  };
  const allowedTools = [
    ...tools.map((tool) => tool.name),
    "sendMessage",
    "getMessage",
    "getMessages",
  ].map((name) => `mcp__stelis__${name}`);
  const claude = (session: BotSession, config: BotConfig<typeof settings>) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      "--mcp-config .mcp.json --strict-mcp-config",
      `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
      "--settings .claude/bot-hooks.json",
      resumeOrStart(session),
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot({
    id,
    name,
    prompt: instructions,
    configurable: settings,
    newSession: claude,
    reopenTerminal: (session, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
    mcpTools: tools,
  });
}
