import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { SummarizeNotes } from "../commands/commands.ts";
import { NotesSummarized } from "../events/events.ts";

// The imperative sibling of a pipeline: plain awaits instead of a machine. The
// first step has no `result`, so a missing NOTES.md fails the workflow on the
// exit code, before an agent is spawned.
export const summarizeNotes = defineWorkflow({
  name: "summarizeNotes",
  trigger: SummarizeNotes,
  handler: async (_summarize, { execute, emit }) => {
    await execute({ command: "test -s NOTES.md" });

    const prompt = (taskId: string) => `Read NOTES.md and summarize it in one sentence.

When the summary is written:
  stelis success --task ${taskId} --data '{"summary": "…"}'
If it cannot be done:
  stelis fail --task ${taskId} --data '{"reason": "…"}'`;

    const summarized = await execute({
      command: ({ taskId }) =>
        `claude --session-id ${taskId} ${shellQuote(prompt(taskId))} ` +
        `--allowedTools "Read,Bash(stelis:*)" --permission-mode dontAsk`,
      result: { summary: z.string() },
      // The dashboard's reopen button resumes the session `command` named.
      reopen: ({ taskId }) => `claude --resume ${taskId}`,
    });

    await emit(NotesSummarized.create({ summary: summarized.summary }));
  },
});
