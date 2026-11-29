import { defineHandler } from "stelisjs";
import {
  ApproveSuggestedIssue,
  CreateIssue,
  WriteIssue,
} from "../commands/commands.ts";
import { SuggestionApproved } from "../events/events.ts";
import { assertNotApproved } from "../utils/assertNotApproved.ts";

export default defineHandler({
  trigger: ApproveSuggestedIssue,
  concurrency: { limit: 1, key: (command) => command.payload.suggestion },
  handler: async ({ payload }, ctx) => {
    const { suggestion, title, prompt } = payload;
    await assertNotApproved(ctx, suggestion);
    const { issueNum } = await CreateIssue.call({});
    await WriteIssue.call({ issueNum, title, prompt });
    await ctx.emit(SuggestionApproved.create({ suggestion, issueNum }));
    return { issueNum };
  },
});
