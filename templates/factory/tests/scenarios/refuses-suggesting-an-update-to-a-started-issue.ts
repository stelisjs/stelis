import type { Scenario } from "stelisjs/testing";
import { SuggestIssueUpdate } from "../../commands/commands.ts";
import { started } from "../given.ts";

export default {
  description: "refuses to suggest an update to an issue that has started",
  given: started(1),
  when: [SuggestIssueUpdate.create({ issueNum: 1, title: "Add two logs" })],
  rejected: "Issue #1 has started; it can no longer change.",
} satisfies Scenario;
