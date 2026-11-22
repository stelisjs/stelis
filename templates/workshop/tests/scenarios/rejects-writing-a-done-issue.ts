import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import {
  IssueCreated,
  IssueMarkedDone,
  IssueWritten,
} from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description: "rejects writing a done issue",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, title: "Write an overview" }),
    IssueMarkedDone.create({ issueNum }),
  ],
  when: [WriteIssue.create({ issueNum, title: "Write a summary" })],
  rejected: "The issue is done.",
  expectUiState: {
    issues: { [issueNum]: { status: "done", title: "Write an overview" } },
    notices: [{ type: "info", message: "The issue is done." }],
  },
} satisfies Scenario<State>;
