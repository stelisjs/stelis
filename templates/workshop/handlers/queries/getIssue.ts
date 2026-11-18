import { defineHandler } from "stelisjs";
import { GetIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { planOf } from "../../projections/issuesSelectors.ts";

export default defineHandler({
  trigger: GetIssue,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const plan = planOf(issue);
    return {
      title: issue.title,
      issue: issue.prompt,
      ...(plan === undefined ? {} : { plan }),
      updates: issue.updates,
    };
  },
});
