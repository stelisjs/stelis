import { defineHandler } from "stelisjs";
import { UpsertPlan } from "../../commands/commands.ts";
import { PlanUpserted } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { planVersionOf } from "../../projections/issuesSelectors.ts";
import { checkIfIssueIsReady, sketchesDrawnIn } from "../../workshop.ts";

export default defineHandler({
  trigger: UpsertPlan,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const { issueNum, plan } = payload;
    const issue = await readIssue(getState, issueNum);
    checkIfIssueIsReady(issue);
    const saved = { ...planVersionOf(issue)?.sketches, ...payload.sketches };
    const sketches = sketchesDrawnIn(plan, saved);
    await emit(PlanUpserted.create({ issueNum, plan, sketches }));
  },
});
