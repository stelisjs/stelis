import { defineBot, shellQuote } from "stelisjs";
import { summarizeNotes } from "../workflows/summarizeNotes.ts";

export const notes = defineBot({
  id: "notes",
  name: "notes",
  state: (session) => ({
    pendingMessages: session.getPendingMessages(),
  }),
  reopenedSessionPrompt: (state) => state.pendingMessages.toString(),
  newSessionPrompt: (
    state,
  ) => `You are the notes assistant for this project. NOTES.md holds one line per
tick, written by an agent once a minute. Answer questions about the notes by reading
NOTES.md. For summaries, call summarizeNotes and report that the workflow started.
Its result appears in the chat widget when it finishes. Say what you are about to do before starting.
Be brief.

${state.pendingMessages.toString()}`,
  newSession: ({ taskId, prompt }) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${taskId} ${shellQuote(prompt)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ sessions, prompt }) =>
      `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --resume ${sessions[0]} ${shellQuote(prompt)}`,
  },
  reopenTerminal: ({ taskId, sessions }) =>
    `claude --model sonnet --resume ${sessions[0] ?? taskId}`,
  mcpTools: [summarizeNotes],
});
