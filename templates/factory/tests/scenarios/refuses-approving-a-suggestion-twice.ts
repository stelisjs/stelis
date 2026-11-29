import type { Scenario } from "stelisjs/testing";
import { ApproveSuggestedIssue } from "../../commands/commands.ts";
import { SuggestionApproved } from "../../events/events.ts";
import { written } from "../given.ts";

export default {
  description: "refuses a suggestion that is already approved",
  given: [
    ...written(1),
    SuggestionApproved.create({ suggestion: "call-1", issueNum: 1 }),
  ],
  when: [
    ApproveSuggestedIssue.create({
      suggestion: "call-1",
      title: "Add a log",
      prompt: "Log it.",
    }),
  ],
  rejected: "This suggestion is already approved as issue #1.",
} satisfies Scenario;
