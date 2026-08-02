// A project the spawned `orchid start` boots against. Port and db come from the
// environment so the test can bind an ephemeral port and point at its own
// Postgres.
import { z } from "zod";
import { event, task, type OrchidConfig } from "event-orchid";

const BranchRebased = event(
  "BranchRebased",
  z.object({ repo: z.string(), branch: z.string(), sha: z.string() }),
);
const RebaseFailed = event(
  "RebaseFailed",
  z.object({ repo: z.string(), branch: z.string(), reason: z.string() }),
);

// Keyed to collide with an `orchidEvents` key while its *name* cannot collide
// with a system event's: assembling the append registry by record key rather
// than by event name would drop `orchid.TaskSucceeded` here.
const TaskSucceeded = event("TaskSucceeded", z.object({ note: z.string() }));

const ChoreDone = event("ChoreDone", z.object({ summary: z.string() }));
const ChoreFailed = event("ChoreFailed", z.object({ reason: z.string() }));

// `prompt` as an input field is per-dispatch content; the `prompt` below is the
// wording that presents it, with something to say when a dispatch omits it.
const rebase = task({
  input: z.object({
    owner: z.string().optional(),
    repo: z.string(),
    branch: z.string(),
    prompt: z.string().optional(),
  }),
  onSuccess: BranchRebased,
  onFail: RebaseFailed,
  prompt: ({ taskId, input }) => `${input.prompt ?? "Rebase the branch onto main."}

Repository ${input.repo}, branch ${input.branch}.

Decisions that are the human's to make go through:
  orchid ask --task ${taskId} --q <key>="question"
If that call times out, resume it with \`orchid wait <ask-id>\`.

Finish with:
  orchid success --task ${taskId} --data '{"sha": "…"}'
  orchid fail --task ${taskId} --data '{"reason": "…"}'`,
});

// A task with no repository fields at all: what git-context inference must not
// filter out.
const chore = task({
  input: z.object({ prompt: z.string(), context: z.string().optional() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ taskId, input }) =>
    [
      input.prompt,
      input.context,
      `Finish with: orchid success --task ${taskId} --data '{"summary": "…"}'`,
    ]
      .filter((part) => part !== undefined)
      .join("\n\n"),
});

const groom = task({
  input: z.object({ repo: z.string() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ taskId, input }) =>
    `Groom ${input.repo} the way this project grooms.\n\n` +
    `Finish with: orchid success --task ${taskId} --data '{"summary": "…"}'`,
});

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { BranchRebased, RebaseFailed, ChoreDone, ChoreFailed, TaskSucceeded },
  tasks: { rebase, chore, groom },
} satisfies OrchidConfig;
