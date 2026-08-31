import { task } from "event-stelis";
import { z } from "zod";
import { NoteAppended, NoteFailed } from "../events/events.ts";

export const appendNote = task({
  input: z.object({ n: z.number() }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
  prompt: ({ taskId, input }) => `Append one line to NOTES.md describing tick ${input.n},
creating the file if it is not there yet. Keep it to one sentence.

When the line is written:
  stelis success --task ${taskId} --data '{"line": "…"}'
If something is a human's call to make:
  stelis ask --task ${taskId} --q <key>="question"
If it cannot be done:
  stelis fail --task ${taskId} --data '{"reason": "…"}'`,
});
