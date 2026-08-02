// A task is an external work item: an input schema plus the events its outcomes
// emit. Nothing here runs — a human or an agent session does the work and reports
// back through the CLI (`orchid claim`, `orchid claude`, `orchid success`).
import { task } from "event-orchid";
import { z } from "zod";
import { NoteAppended, NoteFailed } from "../events/events.ts";

export const appendNote = task({
  input: z.object({ n: z.number() }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
  // Handed to the worker verbatim, so anything it should know — how to report
  // back, that `orchid ask` exists — has to be written here.
  prompt: ({ taskId, input }) => `Append one line to NOTES.md describing tick ${input.n},
creating the file if it is not there yet. Keep it to one sentence.

When the line is written:
  orchid success --task ${taskId} --data '{"line": "…"}'
If something is a human's call to make:
  orchid ask --task ${taskId} --q <key>="question"
If it cannot be done:
  orchid fail --task ${taskId} --data '{"reason": "…"}'`,
});
