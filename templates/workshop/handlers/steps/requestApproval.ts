import { defineHandler } from "stelisjs";
import { RequestApproval } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: RequestApproval,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issueList);
    checkIfIssueIsReady(findIssue(payload.issueNum));
  },
});
