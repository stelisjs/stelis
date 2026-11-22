import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import {
  IssueCreated,
  IssueMerged,
  IssueWritten,
  MergeStarted,
} from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description: "rejects writing a merged issue",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, title: "Add a log" }),
    MergeStarted.create({ issueNum, into: "main" }),
    IssueMerged.create({ issueNum, head: "main", sha: "0123456789abcdef" }),
  ],
  when: [WriteIssue.create({ issueNum, title: "Add a login page" })],
  rejected: "The issue is merged.",
  expectUiState: {
    issues: { [issueNum]: { status: "merged", title: "Add a log" } },
    notices: [{ type: "info", message: "The issue is merged." }],
  },
} satisfies Scenario<State>;
