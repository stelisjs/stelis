import { ChatMessageSent } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { stelisBot } from "../../bots/stelis.ts";
import { IssueCreated } from "../../events/events.ts";
import { chatId, chatOpened, chatSessions, message } from "../sessions.ts";

const threadId = "issue-1";

export default {
  description:
    "answers an issue thread in its own session, leaving the root chat's session as it was",
  given: [
    chatOpened,
    ChatMessageSent.create({
      chatId,
      bot: stelisBot.id,
      messageId: threadId,
      content: "Issue #1",
    }),
    IssueCreated.create({ issueNum: 1, thread: { chatId, threadId } }),
  ],
  when: [
    message("Add a log."),
    message("Rename it.", threadId),
    message("Make it two logs."),
  ],
  expectProjection: [chatSessions, { root: [0, 0], threads: [1] }],
} satisfies Scenario;
