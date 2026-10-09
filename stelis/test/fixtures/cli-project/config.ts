// A project the spawned `stelis start` boots against. Port and db come from the
// environment so the test can bind an ephemeral port and point at its own
// Postgres.
import { z } from "zod";
import { command, defineWorkflow, event, type StelisConfig } from "stelisjs";

const Rebase = command("Rebase", z.object({ repo: z.string(), branch: z.string() }));
const BranchRebased = event(
  "BranchRebased",
  z.object({ repo: z.string(), branch: z.string(), sha: z.string() }),
);

// Keyed to collide with an `stelisEvents` key while its *name* cannot collide
// with a system event's: assembling the append registry by record key rather
// than by event name would drop `stelis.RunSucceeded` here.
const RunSucceeded = event("RunSucceeded", z.object({ note: z.string() }));

// The step waits for the test to report its outcome through the CLI or the API.
const rebase = defineWorkflow({
  name: "rebase",
  trigger: Rebase,
  handler: async (requested, { execute, emit }) => {
    const { sha } = await execute({ command: "sleep 600", result: { sha: z.string() } });
    await emit(BranchRebased.create({ ...requested.payload, sha }));
  },
});

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { BranchRebased, RunSucceeded },
  commands: { Rebase },
  workflows: [rebase],
} satisfies StelisConfig;
