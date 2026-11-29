import { defineHandler } from "stelisjs";
import { ApproveSuggestedUpdate, WriteIssue } from "../commands/commands.ts";
import { SuggestionApproved } from "../events/events.ts";
import { assertNotApproved } from "../utils/assertNotApproved.ts";

export default defineHandler({
  trigger: ApproveSuggestedUpdate,
  concurrency: { limit: 1, key: (command) => command.payload.suggestion },
  handler: async ({ payload }, ctx) => {
    const { suggestion, issueNum, title, prompt } = payload;
    await assertNotApproved(ctx, suggestion);
    await WriteIssue.call({ issueNum, title, prompt });
    await ctx.emit(SuggestionApproved.create({ suggestion, issueNum }));
  },
});
