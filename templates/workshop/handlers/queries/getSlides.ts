import { defineHandler } from "stelisjs";
import { GetSlides } from "../../commands/commands.ts";
import { readIssue } from "../../projections/issueProjection.ts";

export default defineHandler({
  trigger: GetSlides,
  handler: async ({ payload }, { getState }) => {
    const issue = await readIssue(getState, payload.issueNum);
    return { slides: issue.slides };
  },
});
