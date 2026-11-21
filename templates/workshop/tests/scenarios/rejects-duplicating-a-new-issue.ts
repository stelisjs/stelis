import type { Scenario } from "stelisjs/testing";
import { DuplicateIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";

export default {
  description: "duplicates only a started issue",
  given: [IssueCreated.create({ issueNum: 1 })],
  when: [DuplicateIssue.create({ issueNum: 1, workflow: "markdown" })],
  rejected: "The issue is not started yet.",
} satisfies Scenario;
