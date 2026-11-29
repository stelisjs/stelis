import type { Scenario } from "stelisjs/testing";
import { ApproveSuggestedIssue } from "../../commands/commands.ts";
import { IssueCreated, IssueDeleted } from "../../events/events.ts";
import { issues } from "../../projections/issues.ts";

export default {
  description:
    "an approved suggestion creates the issue with the next number and writes its title and text",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueDeleted.create({ issueNum: 1 }),
  ],
  when: [
    ApproveSuggestedIssue.create({
      suggestion: "call-1",
      title: "Add a log",
      prompt: "Log every call.",
    }),
  ],
  expectProjection: [
    issues,
    {
      issues: { 2: { title: "Add a log", prompt: "Log every call." } },
      approvedSuggestions: { "call-1": 2 },
    },
  ],
} satisfies Scenario;
