import { defineHandler } from "stelisjs";
import { SuggestIssueUpdate } from "../commands/commands.ts";
import { readUnstartedIssue } from "../utils/readIssue.ts";

export default defineHandler({
  trigger: SuggestIssueUpdate,
  handler: async ({ payload }, ctx) => {
    await readUnstartedIssue(ctx, payload.issueNum);
  },
});
