import { defineHandler } from "stelisjs";
import { GetSlides } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";

export default defineHandler({
  trigger: GetSlides,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    return { slides: findIssue(payload.issueNum).slides };
  },
});
