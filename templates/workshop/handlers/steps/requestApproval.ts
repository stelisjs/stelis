import { defineHandler } from "stelisjs";
import { RequestApproval } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: RequestApproval,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    checkIfIssueIsReady(findIssue(payload.issueNum));
  },
});
