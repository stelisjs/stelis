// A task is an external work item: an input schema plus the events its outcomes
// emit. Nothing here runs — a human or an agent session does the work and reports
// back through the CLI (`orchid claim`, `orchid claude`, `orchid success`).
import { task } from "event-orchid";
import { z } from "zod";
import { NoteAppended, NoteFailed } from "../events/events.ts";

// `prompt` is an ordinary input field with a per-task default, so the prompt stays
// fixed while a dispatch can still override it.
export const appendNote = task({
  input: z.object({
    n: z.number(),
    prompt: z.string().default(
      "Append one line to NOTES.md describing tick `n` from the task input " +
        "(create the file if it is not there yet). Report the line you wrote as " +
        `--data '{"line": "…"}'.`,
    ),
  }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
});
