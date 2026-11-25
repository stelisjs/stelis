import { resolve } from "node:path";
import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotCwdContext,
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
  worktreeOf: (session: BotCwdContext) => Promise<string | undefined>;
  worktreeInstructions: string;
}

const projectFile = (path: string) =>
  shellQuote(resolve(import.meta.dirname, "..", path));

function chatState(session: BotSessionContext) {
  const pending = session.getPendingMessages();
  const recent = session.getMessages({ withinMs: 10 * 60_000 });
  return {
    resumed: session.resume !== undefined,
    inWorktree: session.cwd !== undefined,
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
  worktreeOf,
  worktreeInstructions,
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
  const allowedIn = ({ cwd }: BotSession) =>
    cwd === undefined ? allowedTools : [...allowedTools, "Bash(git:*)"];
  const claude = (session: BotSession, config: BotConfig<typeof settings>) =>
    [
      `claude --model ${config.model} --effort ${config.effort}`,
      `--mcp-config ${projectFile(".mcp.json")} --strict-mcp-config`,
      `--allowedTools ${shellQuote(allowedIn(session).join(","))} --permission-mode dontAsk`,
      `--settings ${projectFile(".claude/bot-hooks.json")}`,
      resumeOrStart(session),
      shellQuote(session.prompt),
    ].join(" ");

  return defineBot<State, typeof settings>({
    id,
    name,
    configurable: settings,
    cwd: worktreeOf,
    state: chatState,
    newSessionPrompt: (state) =>
      [
        ...(state.resumed
          ? []
          : [
              instructions,
              ...(state.inWorktree ? [worktreeInstructions] : []),
            ]),
        ...promptBlocks(state),
      ].join("\n\n"),
    newSession: (session, _state, config) => claude(session, config),
    reopenTerminal: (session, _state, config) =>
      `claude --model ${config.model} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
    mcpTools: tools,
    continuesRootChat: true,
  });
}
