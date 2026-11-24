import { defineHandler } from "stelisjs";
import { UpsertPlan } from "../commands/commands.ts";
import { PlanUpserted } from "../events/events.ts";
import { readIssue } from "../utils/readIssue.ts";

export default defineHandler({
  trigger: UpsertPlan,
  concurrency: { limit: 1, key: (command) => command.payload.issueNum },
  handler: async ({ payload }, ctx) => {
    const { issueNum, plan } = payload;
    const issue = await readIssue(ctx, issueNum);
    if (issue.stages.length === 0) {
      throw new Error(`Issue #${issueNum} has not started.`);
    }
    if (issue.status === "merged") {
      throw new Error(`Issue #${issueNum} is merged.`);
    }
    await ctx.emit(PlanUpserted.create({ issueNum, plan }));
  },
});
