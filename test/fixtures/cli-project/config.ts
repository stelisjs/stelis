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

// Keyed to collide with a `systemEvents` key while its *name* cannot collide
// with a system event's: assembling the append registry by record key rather
// than by event name would drop `orchid.TaskSucceeded` here.
const TaskSucceeded = event("TaskSucceeded", z.object({ note: z.string() }));

const rebase = task({
  input: z.object({ repo: z.string(), branch: z.string() }),
  onSuccess: BranchRebased,
  onFail: RebaseFailed,
});

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { BranchRebased, RebaseFailed, TaskSucceeded },
  tasks: { rebase },
} satisfies OrchidConfig;
