import type { Scenario } from "stelisjs/testing";
import { FollowPath, OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const issueNum = 1;

export default {
  description: "closes the open issue when the path names no issue",
  given: [IssueCreated.create({ issueNum })],
  when: [
    OpenIssue.create({ issueNum, stepId: "setup" }),
    FollowPath.create({ path: "/" }),
  ],
  expectUiState: { selected: undefined, stepId: undefined },
} satisfies Scenario<State>;
