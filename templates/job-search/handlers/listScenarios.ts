import { defineHandler, describeThreadWorkflow } from "stelisjs";
import { jobWorkflow } from "../bots/workflows.ts";
import { ListScenarios } from "../commands/commands.ts";
import { ScenarioInfo } from "../events/schema.ts";

export default defineHandler({
  trigger: ListScenarios,
  handler: async () => ({
    scenarios: describeThreadWorkflow(jobWorkflow).nested.map((scenario) =>
      ScenarioInfo.parse(scenario),
    ),
  }),
});
