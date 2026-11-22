import { defineHandler } from "stelisjs";
import { WriteIssueTitle } from "../../commands/commands.ts";
import { IssueWritten } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default defineHandler({
  trigger: WriteIssueTitle,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issueList);
    const issue = findIssue(payload.issueNum);
    if (payload.title === issue.title) {
      return;
    }
    await emit(
      IssueWritten.create({ issueNum: issue.issueNum, title: payload.title }),
    );
  },
});
