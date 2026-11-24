import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "starts an issue only once it has a title",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, prompt: "Log every request." }),
  ],
  when: [StartIssue.create({ issueNum, scenario: "implement-simplify" })],
  rejected: "Give the issue a title before starting it.",
} satisfies Scenario;
