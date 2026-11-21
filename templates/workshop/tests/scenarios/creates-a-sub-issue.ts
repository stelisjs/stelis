import type { Scenario } from "stelisjs/testing";
import { NewIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "creates a sub-issue and opens it",
  given: [IssueCreated.create({ issueNum: 1 })],
  when: [NewIssue.create({ dependencyOf: 1 })],
  expectUiState: { selected: 2, issues: { 2: { parent: 1 } } },
} satisfies Scenario<State>;
