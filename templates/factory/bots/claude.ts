import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotSessionContext,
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

function chatState(session: BotSessionContext) {
  const pending = session.getPendingMessages();
  const recent = session.getMessages({ withinMs: 10 * 60_000 });
  return {
    resumed: session.thread?.resume !== undefined,
    threadRoot: session.thread?.root.content,
    earlier: recent.slice(0, recent.length - pending.length),
    messages: pending.map((message) => message.content),
  };
}

type State = ReturnType<typeof chatState>;

function promptBlocks({ resumed, threadRoot, earlier, messages }: State) {
  const conversation = earlier
    .map(({ from, content }) => `${from}: ${content}`)
    .join("\n\n");
  return [
    ...(resumed || threadRoot === undefined
      ? []
      : [
          `## Thread\n\nThis conversation is the thread under the message:\n\n${threadRoot}`,
        ]),
    ...(resumed || earlier.length === 0
      ? []
      : [`## Earlier in this chat, for context\n\n${conversation}`]),
    ...messages.map((text) => `## Message\n\n${text}`),
  ];
}

function resumeOrStart(session: BotSession) {
  const resume = session.thread?.resume;
  return resume === undefined
    ? `--session-id ${session.runId}`
    : `--resume ${resume}`;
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
  const allowedTools = [
    "Agent(web-fetch)",
    "WebFetch",
    "WebSearch",
    "Bash(curl:*)",
    "mcp__stelis__stelis_say",
    "mcp__stelis__stelis_chat_history",
    ...tools.map((tool) => `mcp__stelis__${tool.name}`),
  ];
  const claude = (session: BotSession, config: BotConfig<typeof settings>) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      "--mcp-config .mcp.json --strict-mcp-config",
      `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
      "--settings .claude/bot-hooks.json",
      resumeOrStart(session),
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot<State, typeof settings>({
    id,
    name,
    configurable: settings,
    state: chatState,
    newSessionPrompt: (state) =>
      [...(state.resumed ? [] : [instructions]), ...promptBlocks(state)].join(
        "\n\n",
      ),
    newSession: (session, _state, config) => claude(session, config),
    reopenTerminal: (session, _state, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.thread?.resume ?? session.runId}`,
    mcpTools: tools,
  });
}
