import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotSessionContext,
  type BotTool,
} from "stelisjs";
import { z } from "zod";
import { Effort, Model } from "../events/schema.ts";

interface ClaudeBot {
  id: string;
  name: string;
  model: Model;
  effort: Effort;
  tools: readonly BotTool[];
  instructions: string;
}

function chatState(session: BotSessionContext) {
  const pending = session.getPendingMessages();
  const recent = session.getMessages({ withinMs: 10 * 60_000 });
  return {
    earlier: recent.slice(0, recent.length - pending.length),
    messages: pending.map((message) => message.content),
  };
}

type State = ReturnType<typeof chatState>;

function promptBlocks({ earlier, messages }: State) {
  const conversation = earlier
    .map(({ from, content }) => `${from}: ${content}`)
    .join("\n\n");
  return [
    ...(earlier.length === 0
      ? []
      : [`## Earlier in this chat, for context\n\n${conversation}`]),
    ...messages.map((text) => `## Message\n\n${text}`),
  ];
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
    instructions: z
      .string()
      .default(instructions)
      .meta({ title: "Instructions", format: "multiline" }),
  };
  const allowedTools = [
    ...tools.map((tool) => tool.name),
    "stelis_say",
    "stelis_chat_history",
  ].map((name) => `mcp__stelis__${name}`);
  const claude = (session: BotSession, config: BotConfig<typeof settings>) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      "--mcp-config .mcp.json --strict-mcp-config",
      `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
      "--settings .claude/bot-hooks.json",
      `--session-id ${session.runId}`,
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot<State, typeof settings>({
    id,
    name,
    configurable: settings,
    state: chatState,
    newSessionPrompt: (state, config) =>
      [config.instructions, ...promptBlocks(state)].join("\n\n"),
    newSession: (session, _state, config) => claude(session, config),
    reopenTerminal: (session, _state, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.runId}`,
    mcpTools: tools,
  });
}
