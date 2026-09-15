import { defineBot, shellQuote } from "stelisjs";
import { summarizeNotes } from "../workflows/summarizeNotes.ts";

export const notes = defineBot({
  name: "notes",
  state: (session) => ({
    taskId: session.taskId,
    reopening: session.sessions.length > 0,
    messages: session.messages.map((message) => message.content).join("\n\n"),
  }),
  prompt: (state) =>
    state.reopening
      ? `This turn is run ${state.taskId}: pass it as taskId to the stelis tools.\n\n${state.messages}`
      : `You are the notes assistant for this project. NOTES.md holds one line per
tick, written by an agent once a minute. Answer questions about the notes by reading
NOTES.md. When asked for a summary, run the summarizeNotes tool, wait for it, and report
its summary. Say what you are about to do before starting a tool and report how it ended.
Be brief. Everything the user should see goes through the stelis_say MCP tool; text
printed anywhere else reaches nobody.

${state.messages}`,
  newSessionCli: ({ taskId, prompt }) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${taskId} ${shellQuote(prompt)}`,
  reopenSessionCli: ({ sessions, prompt }) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --resume ${sessions[0]} ${shellQuote(prompt)}`,
  mcpTools: [summarizeNotes],
});
