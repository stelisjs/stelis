import { defineBot, shellQuote, type BotSession, type BotSessionContext } from "stelisjs";
import { z } from "zod";
import { ProposeRefactor, RecordExplanation } from "../commands/commands.ts";
import { BOT, Range } from "../events/schema.ts";

const AgentRequest = z.object({
  chunkId: z.string(),
  requestId: z.string(),
  repo: z.string(),
  prompt: z.string(),
  ranges: z.array(Range),
});
export type AgentRequest = z.infer<typeof AgentRequest>;

const TOOLS = [RecordExplanation, ProposeRefactor];

function parseRequest(content: string): AgentRequest | undefined {
  try {
    return AgentRequest.safeParse(JSON.parse(content)).data;
  } catch {
    return undefined;
  }
}

function fenced(lines: readonly string[]): string {
  let fence = "```";
  while (lines.some((line) => line.includes(fence))) fence += "`";
  return [`${fence}diff`, ...lines, fence].join("\n");
}

function rangeBlock(range: Range): string {
  const lines =
    range.start === range.end ? `line ${range.start}` : `lines ${range.start}–${range.end}`;
  const side = range.side === "additions" ? "new version" : "old version, removed by the change";
  return [`\`${range.file}\`, ${lines} of the ${side}:`, fenced(range.lines)].join("\n");
}

function requestBlock(request: AgentRequest): string {
  return [
    `## Request ${request.requestId}`,
    `chunkId: ${request.chunkId}`,
    `repo: ${request.repo}`,
    `question: ${request.prompt}`,
    ...request.ranges.map(rangeBlock),
  ].join("\n\n");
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
    "You answer a reviewer's questions about lines of a code review. Each request below holds a chunk of changed lines in a git repository, given as the patch lines with their +, - or space prefix, the file path relative to the repo and the line numbers, followed by the reviewer's question.",
    "For each request, one at a time:",
    "1. Read the surrounding code under the repo with `Read`, `Grep` and `Glob` until you can answer the question. Start at the given path and lines.",
    "2. Decide whether the question asks for an explanation or for a refactor, and answer with that one tool. For what the lines do, why they are there or what to check, call `RecordExplanation` with the chunkId, the requestId and a markdown body. For a change, a simpler version or a better way, call `ProposeRefactor` with the chunkId, the requestId, a one-paragraph summary and a unified diff against the current file contents, with `--- a/<path>` and `+++ b/<path>` headers relative to the repo. When the question could be either, explain.",
    "Record exactly one answer per request, then stop. Never change a file yourself: the recorded answer is the whole reply.",
    ...state.requests.map(requestBlock),
  ].join("\n\n");
}

function claudeCommand(session: BotSession, state: State, resume?: string): string {
  const allowed = ["Read", "Grep", "Glob", ...TOOLS.map((tool) => `mcp__stelis__${tool.name}`)];
  return [
    "claude --model claude-opus-5-5 --effort medium --mcp-config .mcp.json --strict-mcp-config",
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
    `claude --model claude-opus-5-5 --resume ${session.sessions[0] ?? session.runId}`,
  mcpTools: TOOLS,
});
