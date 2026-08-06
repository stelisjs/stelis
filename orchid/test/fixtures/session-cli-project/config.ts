// A project whose `chore` tasks get a task session each. Port and db come from
// the environment so the test can bind an ephemeral port and point at its own
// Postgres. Checkpoints are off in the claim: this fixture lives inside orchid's
// own checkout, and uploading that working tree per claim is a long wait for
// something no test here reads.
import { z } from "zod";
import { event, shellQuote, task, type OrchidConfig } from "event-orchid";

const ChoreDone = event("ChoreDone", z.object({ summary: z.string() }));
const ChoreFailed = event("ChoreFailed", z.object({ reason: z.string() }));

const chore = task({
  input: z.object({ prompt: z.string() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ taskId, input }) =>
    `${input.prompt}\n\nFinish with: orchid success --task ${taskId} --data '{"summary": "…"}'`,
});

// Worked by hand alone: a type no session entry names must still behave as it
// did before this project declared any.
const groom = task({
  input: z.object({ prompt: z.string() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ input }) => input.prompt,
});

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { ChoreDone, ChoreFailed },
  tasks: { chore, groom },
  sessionConfig: [
    {
      types: ["chore"],
      maxConcurrent: 1,
      // The claim in front marks the task as being worked under the session's
      // origin; `exec` puts the agent in the shell's place, so shutdown's SIGTERM
      // reaches it rather than a shell that would swallow it.
      command: (task) =>
        `orchid claim ${task.taskId} --code-checkpoint=false && ` +
        `exec claude ${shellQuote(task.prompt)}`,
    },
  ],
} satisfies OrchidConfig;
