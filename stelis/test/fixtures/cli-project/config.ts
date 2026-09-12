// A project the spawned `stelis start` boots against. Port and db come from the
// environment so the test can bind an ephemeral port and point at its own
// Postgres.
import { z } from "zod";
import { event, task, type StelisConfig } from "stelisjs";

const BranchRebased = event(
  "BranchRebased",
  z.object({ repo: z.string(), branch: z.string(), sha: z.string() }),
);
const RebaseFailed = event(
  "RebaseFailed",
  z.object({ repo: z.string(), branch: z.string(), reason: z.string() }),
);

// Keyed to collide with an `stelisEvents` key while its *name* cannot collide
// with a system event's: assembling the append registry by record key rather
// than by event name would drop `stelis.TaskSucceeded` here.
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

Use the MCP tools with taskId ${taskId}. Inspect the Run with stelis_get_task.
For a human decision, call stelis_ask with questions {"key": "question"}.
Save its askId and call stelis_wait with that ID as taskId until answered.
Repeat pending waits without creating another Ask, then continue with data.answers.
Finish with stelis_success and data {"sha": "…"}, or stelis_fail and
data {"reason": "…"}.`,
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
      `Use MCP with taskId ${taskId}: inspect with stelis_get_task, then finish with stelis_success and data {"summary": "…"}.`,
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
    `Use MCP with taskId ${taskId}: inspect with stelis_get_task, then finish with stelis_success and data {"summary": "…"}.`,
});

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { BranchRebased, RebaseFailed, ChoreDone, ChoreFailed, TaskSucceeded },
  tasks: { rebase, chore, groom },
} satisfies StelisConfig;
