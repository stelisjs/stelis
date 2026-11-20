import { defineHandler } from "stelisjs";
import { GetIssue } from "../../commands/commands.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { planOf } from "../../projections/issuesSelectors.ts";

export default defineHandler({
  trigger: GetIssue,
  handler: async ({ payload }, { getState }) => {
    const issue = await readIssue(getState, payload.issueNum);
    const plan = planOf(issue);
    return {
      title: issue.title,
      issue: issue.prompt,
      ...(plan === undefined ? {} : { plan }),
      updates: issue.updates,
    };
  },
});
