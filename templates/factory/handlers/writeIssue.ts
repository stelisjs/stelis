import { defineHandler } from "stelisjs";
import { WriteIssue } from "../commands/commands.ts";
import { IssueWritten } from "../events/events.ts";
import { readUnstartedIssue } from "../utils/readIssue.ts";

const changed = (written: string | undefined, kept: string) =>
  written === kept ? undefined : written;

export default defineHandler({
  trigger: WriteIssue,
  concurrency: { limit: 1, key: (command) => command.payload.issueNum },
  handler: async ({ payload }, ctx) => {
    const issue = await readUnstartedIssue(ctx, payload.issueNum);
    const title = changed(payload.title, issue.title);
    const prompt = changed(payload.prompt, issue.prompt);
    if (title === undefined && prompt === undefined) {
      return;
    }
    await ctx.emit(
      IssueWritten.create({ issueNum: issue.issueNum, title, prompt }),
    );
  },
});
