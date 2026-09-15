import { defineBot, shellQuote, type ChatMessage } from "stelisjs";
import { summarizeNotes } from "../workflows/summarizeNotes.ts";

// Interactive, so the dashboard terminal takes keystrokes; the Stop hook in
// `.claude/bot-hooks.json` ends the session when a turn is over.
const claude =
  "claude --model sonnet --mcp-config .mcp.json --strict-mcp-config " +
  '--allowedTools "Read,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json';

const said = (messages: readonly ChatMessage[]) =>
  messages.map((message) => message.content).join("\n\n");

export const notes = defineBot({
  name: "notes",
  persona: `You are the notes assistant for this project. NOTES.md holds one line per
tick, written by an agent once a minute. Answer questions about the notes by reading
NOTES.md. When asked for a summary, run the summarizeNotes tool, wait for it, and report
its summary. Say what you are about to do before starting a tool and report how it ended.
Be brief. Everything the user should see goes through the stelis_say MCP tool; text
printed anywhere else reaches nobody.`,
  command: ({ taskId, prompt, messages }) =>
    `${claude} --session-id ${taskId} ${shellQuote(`${prompt}\n\n${said(messages)}`)}`,
  // The resumed conversation was told the first run's id; each turn is a new run.
  reopen: ({ taskId, sessions, messages }) =>
    `${claude} --resume ${sessions[0]} ${shellQuote(
      `This turn is run ${taskId}: pass it as taskId to the stelis tools.\n\n${said(messages)}`,
    )}`,
  tools: [summarizeNotes],
});
