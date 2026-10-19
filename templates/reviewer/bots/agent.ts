import { defineBot, shellQuote, type BotSession, type BotSessionContext } from "stelisjs";
import { ProposeRefactor, ReadChunk, RecordExplanation } from "../commands/commands.ts";
import { BOT } from "../events/schema.ts";

export interface AgentRequest {
  chunkId: string;
  requestId: string;
  repo: string;
  prompt: string;
}

const TOOLS = [ReadChunk, RecordExplanation, ProposeRefactor];

function parseRequest(content: string): AgentRequest | undefined {
  try {
    const parsed = JSON.parse(content) as Partial<AgentRequest>;
    return typeof parsed.chunkId === "string" &&
      typeof parsed.requestId === "string" &&
      typeof parsed.repo === "string" &&
      typeof parsed.prompt === "string"
      ? {
          chunkId: parsed.chunkId,
          requestId: parsed.requestId,
          repo: parsed.repo,
          prompt: parsed.prompt,
        }
      : undefined;
  } catch {
    return undefined;
  }
}

function agentState(session: BotSessionContext) {
  const requests = session
    .getPendingMessages()
    .map((message) => parseRequest(message.content))
    .filter((request) => request !== undefined);
  return { requests, repos: [...new Set(requests.map((request) => request.repo))] };
}

type State = ReturnType<typeof agentState>;

function prompt(state: State): string {
  return [
    "You answer a reviewer's questions about lines of a code review. Each request names a chunk of changed lines in a git repository and carries the reviewer's question as `prompt`:",
    JSON.stringify(state.requests),
    "For each request, one at a time:",
    "1. Call `ReadChunk` with its chunkId. The ranges hold the patch lines exactly as the diff shows them, with their +, - or space prefix.",
    "2. Read the surrounding code under the repo with `Read`, `Grep` and `Glob` until you can answer the question.",
    "3. Decide whether the question asks for an explanation or for a refactor, and answer with that one tool. For what the lines do, why they are there or what to check, call `RecordExplanation` with the chunkId, the requestId and a markdown body. For a change, a simpler version or a better way, call `ProposeRefactor` with the chunkId, the requestId, a one-paragraph summary and a unified diff against the current file contents, with `--- a/<path>` and `+++ b/<path>` headers relative to the repo. When the question could be either, explain.",
    "Record exactly one answer per request, then stop. Never change a file yourself: the recorded answer is the whole reply.",
  ].join("\n");
}

function claudeCommand(session: BotSession, state: State, resume?: string): string {
  const allowed = ["Read", "Grep", "Glob", ...TOOLS.map((tool) => `mcp__stelis__${tool.name}`)];
  return [
    "claude --model sonnet --effort medium --mcp-config .mcp.json --strict-mcp-config",
    ...(state.repos.length ? [`--add-dir ${state.repos.map(shellQuote).join(" ")}`] : []),
    `--allowedTools ${shellQuote(allowed.join(","))} --permission-mode dontAsk`,
    "--settings .claude/bot-hooks.json",
    resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

export const agent = defineBot<State>({
  id: BOT,
  name: "Agent",
  state: agentState,
  newSessionPrompt: prompt,
  reopenedSessionPrompt: prompt,
  newSession: (session, state) => claudeCommand(session, state),
  reopenSession: {
    withinMs: 5 * 60_000,
    command: (session, state) =>
      claudeCommand(session, state, session.sessions[0] ?? session.runId),
  },
  reopenTerminal: (session) =>
    `claude --model sonnet --resume ${session.sessions[0] ?? session.runId}`,
  mcpTools: TOOLS,
});
