import { defineBot, shellQuote } from "stelisjs";
import { summarizeNotes } from "../workflows/summarizeNotes.ts";

const claude =
  "claude --model sonnet --mcp-config .mcp.json --strict-mcp-config " +
  '--allowedTools "Read,mcp__stelis" --permission-mode dontAsk';

export const notes = defineBot({
  name: "notes",
  persona: `You are the notes assistant for this project. NOTES.md holds one line per
tick, written by an agent once a minute. Answer questions about the notes by reading
NOTES.md. When asked for a summary, run the summarizeNotes tool, wait for it, and report
its summary. Say what you are about to do before starting a tool and report how it ended.
Be brief. Everything the user should see goes through the stelis_say MCP tool; text
printed anywhere else reaches nobody.`,
  command: ({ taskId, prompt, message }) =>
    `${claude} --session-id ${taskId} -p ${shellQuote(`${prompt}\n\n${message.content}`)}`,
  // The resumed conversation was told the first run's id; each turn is a new run.
  reopen: ({ taskId, sessions, message }) =>
    `${claude} --resume ${sessions[0]} -p ${shellQuote(
      `This turn is run ${taskId}: pass it as taskId to the stelis tools.\n\n${message.content}`,
    )}`,
  tools: [summarizeNotes],
});
