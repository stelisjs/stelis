import { defineHandler } from "stelisjs";
import { GetIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { issueText } from "../../workshop.ts";

export default defineHandler({
  trigger: GetIssue,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    return {
      issue: issueText(issue),
      ...(issue.plan === undefined ? {} : { plan: issue.plan }),
      updates: issue.updates,
    };
  },
});
