import { defineHandler } from "stelisjs";
import { ListScenarios } from "../commands/commands.ts";
import { factory } from "../factory.config.ts";
import { stagesOf } from "./startIssue.ts";

export default defineHandler({
  trigger: ListScenarios,
  handler: async () => ({
    scenarios: factory.scenarios.map((scenario) => ({
      id: scenario.id,
      name: scenario.name,
      description: scenario.description,
      stages: stagesOf(scenario).stages,
    })),
  }),
});
