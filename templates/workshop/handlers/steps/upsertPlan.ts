import { defineHandler } from "stelisjs";
import { UpsertPlan } from "../../commands/commands.ts";
import { PlanUpserted } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: UpsertPlan,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issueList);
    checkIfIssueIsReady(findIssue(payload.issueNum));
    await emit(PlanUpserted.create(payload));
  },
});
