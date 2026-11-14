import { defineHandler } from "stelisjs";
import { UpsertPlan } from "../../commands/commands.ts";
import { PlanUpserted } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: UpsertPlan,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    checkIfIssueIsReady(findIssue(payload.issueNum));
    await emit(PlanUpserted.create(payload));
  },
});
