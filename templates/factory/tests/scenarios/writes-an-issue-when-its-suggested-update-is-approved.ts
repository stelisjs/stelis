import type { Scenario } from "stelisjs/testing";
import { ApproveSuggestedUpdate } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { written } from "../given.ts";

export default {
  description:
    "an approved update writes the fields it gives into the issue and keeps the others",
  given: written(1),
  when: [
    ApproveSuggestedUpdate.create({
      suggestion: "call-1",
      issueNum: 1,
      title: "Add two logs",
    }),
  ],
  expectProjection: [
    issues,
    {
      issues: { 1: { title: "Add two logs", prompt: "Log it." } },
      approvedSuggestions: { "call-1": 1 },
    },
  ],
} satisfies Scenario;
