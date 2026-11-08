import { z } from "zod";
import { command, defineWorkflow, event, type StelisConfig } from "stelisjs";

const Rebase = command("Rebase", z.object({ repo: z.string(), branch: z.string() }));
const BranchRebased = event(
  "BranchRebased",
  z.object({ repo: z.string(), branch: z.string(), sha: z.string() }),
);

const RunSucceeded = event("RunSucceeded", z.object({ note: z.string() }));

const rebase = defineWorkflow({
  name: "rebase",
  trigger: Rebase,
  handler: async (requested, { execute, emit }) => {
    const rebased = await execute({ command: "sleep 600", result: { sha: z.string() } });
    if (rebased.status === "succeeded")
      await emit(BranchRebased.create({ ...requested.payload, sha: rebased.sha }));
  },
});

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { BranchRebased, RunSucceeded },
  commands: { Rebase },
  workflows: [rebase],
} satisfies StelisConfig;
