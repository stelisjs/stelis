import type { Scenario } from "stelisjs/testing";
import { LoadScenarios } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description: "lists the scenarios an issue can start with",
  when: [LoadScenarios.create({})],
  expectUiState: {
    scenarios: [
      { id: "implement-simplify", name: "Implement, simplify" },
      { id: "implement-review", name: "Implement, review" },
      { id: "plan-implement-review", name: "Plan, implement, review" },
    ],
  },
} satisfies Scenario<State>;
