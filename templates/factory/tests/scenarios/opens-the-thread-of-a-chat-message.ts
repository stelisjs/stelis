import type { Scenario } from "stelisjs/testing";
import { OpenIssue, OpenThread } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const chatId = "chat";

export default {
  description:
    "opens the thread of a chat message in the factory chat and leaves the open issue as it is",
  given: [
    IssueCreated.create({ issueNum: 1, thread: { chatId, threadId: "one" } }),
    IssueCreated.create({ issueNum: 2, thread: { chatId, threadId: "two" } }),
  ],
  when: [
    OpenIssue.create({ issueNum: 1 }),
    OpenThread.create({ messageId: "two" }),
  ],
  expectUiState: { selected: 1, thread: "two" },
} satisfies Scenario<State>;
