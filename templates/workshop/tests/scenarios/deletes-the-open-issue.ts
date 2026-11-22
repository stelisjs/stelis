import type { Scenario } from "stelisjs/testing";
import { DiscardIssue, SelectIssue } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "deletes the open issue from the sidebar and says so",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueWritten.create({ issueNum: 1, title: "Add a log" }),
    IssueCreated.create({ issueNum: 2 }),
    IssueWritten.create({ issueNum: 2, title: "Add a login page" }),
  ],
  when: [
    SelectIssue.create({ issueNum: 2 }),
    DiscardIssue.create({ issueNum: 2, runIds: [] }),
  ],
  expectUiState: {
    selected: undefined,
    issues: { 1: { title: "Add a log" }, 2: undefined },
    notices: [{ type: "info", message: "Issue #2 was deleted." }],
  },
} satisfies Scenario<State>;
