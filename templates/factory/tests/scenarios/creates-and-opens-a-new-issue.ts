import type { Scenario } from "stelisjs/testing";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "creates an empty issue and opens it",
  when: [NewIssue.create({})],
  expectUiState: {
    selected: 1,
    issues: { 1: { title: "", prompt: "", stages: [] } },
  },
} satisfies Scenario<State>;
