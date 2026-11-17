import { defineHandler } from "stelisjs";
import { WriteIssueTitle } from "../../commands/commands.ts";
import { IssueWritten } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";

export default defineHandler({
  trigger: WriteIssueTitle,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.status === "merged") {
      throw new Error("The issue is merged.");
    }
    if (payload.title === issue.title) {
      return;
    }
    await emit(IssueWritten.create({ issueNum: issue.issueNum, title: payload.title }));
  },
});
