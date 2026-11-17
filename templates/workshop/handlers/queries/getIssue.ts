import { defineHandler } from "stelisjs";
import { GetIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";

export default defineHandler({
  trigger: GetIssue,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    return {
      title: issue.title,
      issue: issue.prompt,
      ...(issue.plan === undefined ? {} : { plan: issue.plan }),
      updates: issue.updates,
    };
  },
});
