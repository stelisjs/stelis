import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { SummarizeNotes } from "../commands/commands.ts";
import { NotesSummarized } from "../events/events.ts";

// The first step has no `result`, so a missing NOTES.md fails the workflow on
// the exit code, before an agent is spawned.
export const summarizeNotes = defineWorkflow({
  name: "summarizeNotes",
  trigger: SummarizeNotes,
  handler: async (_summarize, { execute, emit }) => {
    await execute({ command: "test -s NOTES.md" });

    const prompt = (runId: string) => `Read NOTES.md and summarize it in one sentence.

Use the stelis MCP tools with runId ${runId}. Inspect the run with
stelis_get_run before acting. When the summary is ready, call stelis_success
with data {"summary": "…"}. If the work cannot be done, call stelis_fail with
data {"reason": "…"}.`;

    const summarized = await execute({
      command: ({ runId }) =>
        `claude --model sonnet --session-id ${runId} ${shellQuote(prompt(runId))} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,mcp__stelis" --permission-mode dontAsk`,
      result: { summary: z.string() },
      // The dashboard's reopen button resumes the session `command` named.
      reopen: ({ runId }) =>
        `claude --model sonnet --resume ${runId} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,mcp__stelis" --permission-mode dontAsk`,
    });

    await emit(NotesSummarized.create({ summary: summarized.summary }));
    return { summary: summarized.summary };
  },
});
