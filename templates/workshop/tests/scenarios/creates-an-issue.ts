import type { Scenario } from "stelisjs/testing";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "creates an issue and opens it",
  when: [NewIssue.create({})],
  expectUiState: { selected: 1, issues: { 1: { status: "new", title: "", prompt: "" } } },
} satisfies Scenario<State>;
