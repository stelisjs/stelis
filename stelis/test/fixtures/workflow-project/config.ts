// A workflow of three steps: a plain shell one, one reporting a structured
// result (after a rejected attempt), and one consuming it. Port and db come from
// the environment so the test can bind an ephemeral port and its own Postgres.
import { z } from "zod";
import { command, defineWorkflow, event, type StelisConfig } from "stelisjs";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const SlowRequested = command("SlowRequested", z.object({}));
const PlanShipped = event("PlanShipped", z.object({ plan: z.string() }));

const issueFlow = defineWorkflow({
  name: "issueFlow",
  trigger: IssueAssigned,
  handler: async (issue, { execute, emit }) => {
    await execute({ command: "true" });
    // The first report fails the result schema, so the CLI prints the zod issues
    // and the corrected one completes the step.
    const planned = await execute({
      command: ({ taskId }) =>
        `stelis success --task ${taskId} --data '{"plan": 42}'; ` +
        `stelis success --task ${taskId} --data '{"plan": "plan for ${issue.payload.url}"}'`,
      result: { plan: z.string() },
    });
    await execute({ command: `echo "consumed: ${planned.plan}"` });
    await emit(PlanShipped.create({ plan: planned.plan }));
  },
});

const slowFlow = defineWorkflow({
  name: "slowFlow",
  trigger: SlowRequested,
  handler: async (_slow, { execute }) => {
    await execute({ command: "sleep 600" });
  },
});

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { IssueAssigned, PlanShipped },
  commands: { SlowRequested },
  workflows: [issueFlow, slowFlow],
} satisfies StelisConfig;
