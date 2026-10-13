import {
  defineBot,
  shellQuote,
  type BotSession,
  type BotSessionContext,
  type BotTool,
} from "stelisjs";

export interface ReviewRequest {
  chunkId: string;
  requestId: string;
  repo: string;
}

function parseRequest(content: string): ReviewRequest | undefined {
  try {
    const parsed = JSON.parse(content) as Partial<ReviewRequest>;
    return typeof parsed.chunkId === "string" &&
      typeof parsed.requestId === "string" &&
      typeof parsed.repo === "string"
      ? { chunkId: parsed.chunkId, requestId: parsed.requestId, repo: parsed.repo }
      : undefined;
  } catch {
    return undefined;
  }
}

export function reviewState(session: BotSessionContext) {
  const requests = session
    .getPendingMessages()
    .map((message) => parseRequest(message.content))
    .filter((request) => request !== undefined);
  return { requests, repos: [...new Set(requests.map((request) => request.repo))] };
}

type State = ReturnType<typeof reviewState>;

export function claudeCommand(
  tools: readonly BotTool[],
  session: BotSession,
  state: State,
  resume?: string,
): string {
  const allowed = ["Read", "Grep", "Glob", ...tools.map((tool) => `mcp__stelis__${tool.name}`)];
  return [
    "claude --model sonnet --effort medium --mcp-config .mcp.json --strict-mcp-config",
    ...(state.repos.length ? [`--add-dir ${state.repos.map(shellQuote).join(" ")}`] : []),
    `--allowedTools ${shellQuote(allowed.join(","))} --permission-mode dontAsk`,
    "--settings .claude/bot-hooks.json",
    resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

export function reviewBot(spec: {
  id: string;
  name: string;
  tools: readonly BotTool[];
  prompt: (requests: string) => string;
}) {
  return defineBot<State>({
    id: spec.id,
    name: spec.name,
    state: reviewState,
    newSessionPrompt: (state) => spec.prompt(JSON.stringify(state.requests)),
    reopenedSessionPrompt: (state) => spec.prompt(JSON.stringify(state.requests)),
    newSession: (session, state) => claudeCommand(spec.tools, session, state),
    reopenSession: {
      withinMs: 5 * 60_000,
      command: (session, state) =>
        claudeCommand(spec.tools, session, state, session.sessions[0] ?? session.runId),
    },
    reopenTerminal: (session) =>
      `claude --model sonnet --resume ${session.sessions[0] ?? session.runId}`,
    mcpTools: spec.tools,
  });
}
