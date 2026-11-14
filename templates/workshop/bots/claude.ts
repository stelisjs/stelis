import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotSessionContext,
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

function pendingMessages(session: BotSessionContext) {
  return { messages: session.getPendingMessages().map((message) => message.content) };
}

type State = ReturnType<typeof pendingMessages>;

const messageBlocks = ({ messages }: State) => messages.map((text) => `## Message\n\n${text}`);

export function defineClaudeBot({ id, name, model, effort, tools, instructions }: ClaudeBot) {
  const settings = {
    model: Model.default(model).meta({ title: "Model" }),
    effort: Effort.default(effort).meta({ title: "Effort" }),
  };
  const allowedTools = [...tools.map((tool) => tool.name), "stelis_say", "stelis_chat_history"].map(
    (name) => `mcp__stelis__${name}`,
  );
  const claude = (session: BotSession, config: BotConfig<typeof settings>, resume?: string) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      "--mcp-config .mcp.json --strict-mcp-config",
      `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
      "--settings .claude/bot-hooks.json",
      resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot<State, typeof settings>({
    id,
    name,
    configurable: settings,
    state: pendingMessages,
    newSessionPrompt: (state) => [instructions, ...messageBlocks(state)].join("\n\n"),
    reopenedSessionPrompt: (state) => messageBlocks(state).join("\n\n"),
    newSession: (session, _state, config) => claude(session, config),
    reopenSession: {
      withinMs: 10 * 60_000,
      command: (session, _state, config) =>
        claude(session, config, session.sessions[0] ?? session.runId),
    },
    reopenTerminal: (session, _state, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.sessions[0] ?? session.runId}`,
    mcpTools: tools,
  });
}
