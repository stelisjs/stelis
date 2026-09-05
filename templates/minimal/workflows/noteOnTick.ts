import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { NoteAppended, Tick } from "../events/events.ts";

// `maxConcurrent: 1`, so a minute tick never spawns a second agent while the
// last one is still writing.
export const noteOnTick = defineWorkflow({
  name: "noteOnTick",
  trigger: Tick,
  maxConcurrent: 1,
  handler: async (tick, { execute, emit }) => {
    const prompt = (taskId: string) => `Append one line to NOTES.md describing tick ${tick.payload.n},
creating the file if it is not there yet. Keep it to one sentence.

When the line is written:
  stelis success --task ${taskId} --data '{"line": "…"}'
If something is a human's call to make:
  stelis ask --task ${taskId} --q <key>="question"
If it cannot be done:
  stelis fail --task ${taskId} --data '{"reason": "…"}'`;

    const noted = await execute({
      command: ({ taskId }) =>
        `claude --session-id ${taskId} ${shellQuote(prompt(taskId))} ` +
        `--allowedTools "Read,Edit,Write,Bash(stelis:*)" --permission-mode dontAsk`,
      result: { line: z.string() },
      // The dashboard's reopen button resumes the session `command` named.
      reopen: ({ taskId }) => `claude --resume ${taskId}`,
    });

    await emit(NoteAppended.create({ n: tick.payload.n, line: noted.line }));
  },
});
