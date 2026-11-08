import { z } from "zod";
import { command, defineHandler, defineWorkflow, event, type StelisConfig } from "stelisjs";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const AssignIssue = command("AssignIssue", z.object({ url: z.string() }));
const assignIssue = defineHandler({
  trigger: AssignIssue,
  handler: async ({ payload }, { emit }) => {
    await emit(IssueAssigned.create(payload));
  },
});
const SlowRequested = command("SlowRequested", z.object({}));
const PlanShipped = event("PlanShipped", z.object({ plan: z.string() }));

const issueFlow = defineWorkflow({
  name: "issueFlow",
  trigger: IssueAssigned,
  handler: async (issue, { execute, emit }) => {
    await execute({ command: "true" });
    const planned = await execute({
      command: ({ runId }) => {
        const rejectedReport = `stelis success --run ${runId} --data '{"plan": 42}'`;
        const correctedReport = `stelis success --run ${runId} --data '{"plan": "plan for ${issue.payload.url}"}'`;
        return `${rejectedReport}; ${correctedReport}`;
      },
      result: { plan: z.string() },
    });
    if (planned.status === "failed") return;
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
  commands: { SlowRequested, AssignIssue },
  handlers: [assignIssue],
  workflows: [issueFlow, slowFlow],
} satisfies StelisConfig;
