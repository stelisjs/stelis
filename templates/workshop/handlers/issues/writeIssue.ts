import { defineHandler } from "stelisjs";
import { WriteIssue } from "../../commands/commands.ts";
import { IssueWritten } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";

export default defineHandler({
  trigger: WriteIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.status !== "new") {
      throw new Error("The issue is already being implemented.");
    }
    await emit(
      IssueWritten.create({
        issueNum: issue.issueNum,
        title: payload.title ?? issue.title,
        prompt: payload.prompt ?? issue.prompt,
      }),
    );
  },
});
