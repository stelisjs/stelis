import type { Scenario } from "stelisjs/testing";
import { OpenThread } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const chatId = "chat";

export default {
  description: "opens the issue whose thread is under a chat message",
  given: [
    IssueCreated.create({ issueNum: 1, thread: { chatId, threadId: "one" } }),
    IssueCreated.create({ issueNum: 2, thread: { chatId, threadId: "two" } }),
  ],
  when: [OpenThread.create({ messageId: "two" })],
  expectUiState: { selected: 2, thread: undefined },
} satisfies Scenario<State>;
