import { defineHandler } from "stelisjs";
import { ReadIssue } from "../../commands/commands.ts";
import { issue } from "../../projections/issueProjection.ts";

export default defineHandler({
  trigger: ReadIssue,
  handler: async ({ payload }, { getState }) => ({
    state: await getState(issue(payload.issueNum)),
  }),
});
