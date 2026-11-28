import type { Scenario } from "stelisjs/testing";
import { DeleteIssue, OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "deletes the open issue, closes it and says so",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
  ],
  when: [
    OpenIssue.create({ issueNum: 2 }),
    DeleteIssue.create({ issueNum: 2 }),
  ],
  expectUiState: {
    selected: undefined,
    issues: { 1: { issueNum: 1 }, 2: undefined },
    notices: [{ type: "info", message: "Issue #2 was deleted." }],
  },
} satisfies Scenario<State>;
