import type { Scenario } from "stelisjs/testing";
import { FollowPath, OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "opens a draft from its path in place of the open issue",
  given: [IssueCreated.create({ issueNum: 1 })],
  when: [
    OpenIssue.create({ issueNum: 1 }),
    FollowPath.create({ path: "/issue/new" }),
  ],
  expectUiState: { draft: true, selected: undefined },
} satisfies Scenario<State>;
