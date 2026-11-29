import type { Scenario } from "stelisjs/testing";
import { OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "opens an issue and leaves the factory chat without a thread",
  given: [
    IssueCreated.create({
      issueNum: 1,
      thread: { channelId: "chat", threadId: "one" },
    }),
  ],
  when: [OpenIssue.create({ issueNum: 1 })],
  expectUiState: { selected: 1, thread: undefined },
} satisfies Scenario<State>;
