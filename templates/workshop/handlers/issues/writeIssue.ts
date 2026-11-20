import { defineHandler } from "stelisjs";
import { WriteIssue } from "../../commands/commands.ts";
import { IssueWritten } from "../../events/events.ts";
import { closedReason, issues } from "../../projections/issuesProjection.ts";

const changed = (written: string | undefined, kept: string) =>
  written === kept ? undefined : written;

export default defineHandler({
  trigger: WriteIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const closed = closedReason(issue);
    if (closed) {
      throw new Error(closed);
    }
    const title = changed(payload.title, issue.title);
    const prompt = changed(payload.prompt, issue.prompt);
    if (title === undefined && prompt === undefined) {
      return;
    }
    await emit(IssueWritten.create({ issueNum: issue.issueNum, title, prompt }));
  },
});
