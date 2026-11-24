import { defineHandler, PostBotMessage } from "stelisjs";
import { stelisBot } from "../bots/stelis.ts";
import { CreateIssue } from "../commands/commands.ts";
import { IssueCreated } from "../events/events.ts";
import { issues } from "../projections/issues.ts";

export default defineHandler({
  trigger: CreateIssue,
  concurrency: { limit: 1 },
  handler: async (_, { getState, emit }) => {
    const state = await getState(issues);
    const issueNum = state.last + 1;
    const { chatId, messageId } = await PostBotMessage.call({
      bot: stelisBot.id,
      content: `Issue #${issueNum}`,
    });
    await emit(
      IssueCreated.create({
        issueNum,
        thread: { chatId, threadId: messageId },
      }),
    );
    return { issueNum };
  },
});
