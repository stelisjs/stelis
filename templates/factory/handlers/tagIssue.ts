import { defineHandler } from "stelisjs";
import { TagIssue } from "../commands/commands.ts";
import { IssueTagged } from "../events/events.ts";
import { readIssue } from "../utils/readIssue.ts";

export default defineHandler({
  trigger: TagIssue,
  concurrency: { limit: 1, key: (command) => command.payload.issueNum },
  handler: async ({ payload }, ctx) => {
    const issue = await readIssue(ctx, payload.issueNum);
    const tags = [...new Set(payload.tags)];
    if (tags.join("\n") === issue.tags.join("\n")) {
      return;
    }
    await ctx.emit(IssueTagged.create({ issueNum: issue.issueNum, tags }));
  },
});
