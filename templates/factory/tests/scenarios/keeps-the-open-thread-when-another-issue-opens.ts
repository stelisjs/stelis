import type { Scenario } from "stelisjs/testing";
import { CloseIssue, OpenIssue, OpenThread } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const channelId = "chat";

export default {
  description:
    "keeps the thread open in the factory chat while issues open and close",
  given: [
    IssueCreated.create({
      issueNum: 1,
      thread: { channelId, threadId: "one" },
    }),
    IssueCreated.create({
      issueNum: 2,
      thread: { channelId, threadId: "two" },
    }),
  ],
  when: [
    OpenThread.create({ messageId: "two" }),
    OpenIssue.create({ issueNum: 1 }),
    CloseIssue.create({}),
  ],
  expectUiState: { selected: undefined, thread: "two" },
} satisfies Scenario<State>;
