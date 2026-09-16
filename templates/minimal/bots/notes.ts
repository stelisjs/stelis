import { defineBot, shellQuote } from "stelisjs";
import { summarizeNotes } from "../workflows/summarizeNotes.ts";

export const notes = defineBot({
  name: "notes",
  state: (session) => ({
    reopening: session.sessions.length > 0,
    messages: session.messages.map((message) => message.content).join("\n\n"),
  }),
  prompt: (state) =>
    state.reopening
      ? state.messages
      : `You are the notes assistant for this project. NOTES.md holds one line per
tick, written by an agent once a minute. Answer questions about the notes by reading
NOTES.md. For summaries, call summarizeNotes and report that the workflow started.
Its result appears in the chat widget when it finishes. Say what you are about to do before starting.
Be brief.

${state.messages}`,
  newSession: ({ taskId, prompt }) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${taskId} ${shellQuote(prompt)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ sessions, prompt }) =>
      `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --resume ${sessions[0]} ${shellQuote(prompt)}`,
  },
  mcpTools: [summarizeNotes],
});
