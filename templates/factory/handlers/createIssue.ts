import { defineHandler, PostSystemMessage } from "stelisjs";
import { issuesChannel } from "../channels/issues.ts";
import { CreateIssue } from "../commands/commands.ts";
import { IssueCreated } from "../events/events.ts";
import { issues } from "../projections/issues.ts";

export default defineHandler({
  trigger: CreateIssue,
  concurrency: { limit: 1 },
  handler: async (_, { getState, emit }) => {
    const state = await getState(issues);
    const issueNum = state.last + 1;
    const { channelId, messageId } = await PostSystemMessage.call({
      channelId: issuesChannel.id,
      content: `Issue #${issueNum}`,
    });
    await emit(
      IssueCreated.create({
        issueNum,
        thread: { channelId, threadId: messageId },
      }),
    );
    return { issueNum };
  },
});
