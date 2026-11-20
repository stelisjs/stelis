import { defineHandler } from "stelisjs";
import { MarkIssueDone } from "../../commands/commands.ts";
import { IssueMarkedDone } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { checkIfIssueIsReady, closeSessions } from "../../workshop.ts";

export default defineHandler({
  trigger: MarkIssueDone,
  handler: async ({ payload }, ctx) => {
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(payload.issueNum);
    checkIfIssueIsReady(issue);
    await ctx.emit(IssueMarkedDone.create({ issueNum: issue.issueNum }));
    await closeSessions(ctx, issue);
  },
});
