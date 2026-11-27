import type { Scenario } from "stelisjs/testing";
import { LoadScenarios } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "lists the scenarios an issue can start with",
  when: [LoadScenarios.create({})],
  expectUiState: {
    scenarios: [
      {
        id: "implement-simplify",
        name: "Implement, simplify",
        stages: [
          "Setup",
          "Implement",
          "Simplify",
          "Format",
          "Lint",
          "Test",
          "Commit",
          "Merge",
        ],
      },
      { id: "implement-review", name: "Implement, review" },
      { id: "plan-implement-review", name: "Plan, implement, review" },
      {
        id: "implement-opus",
        name: "Implement (Opus)",
        description: "One Opus session implements the issue.",
      },
      {
        id: "implement-fable",
        name: "Implement (Fable)",
        description: "One Fable session implements the issue.",
      },
    ],
  },
} satisfies Scenario<State>;
