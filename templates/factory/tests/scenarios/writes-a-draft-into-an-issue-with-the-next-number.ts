import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { NewIssue, WriteDraft } from "../../commands/commands.ts";
import { IssueCreated, IssueDeleted } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description:
    "the first message of a draft creates the issue with the next number, with its thread, and opens it",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueDeleted.create({ issueNum: 1 }),
  ],
  when: [NewIssue.create({}), WriteDraft.create({ text: "Log every call." })],
  expectUiState: {
    draft: undefined,
    selected: 2,
    last: 2,
    issues: {
      2: {
        status: "new",
        thread: { channelId: expect.any(String), threadId: expect.any(String) },
      },
    },
  },
} satisfies Scenario<State>;
