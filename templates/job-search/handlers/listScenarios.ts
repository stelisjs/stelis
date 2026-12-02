import { defineHandler, describeWorkflow, type WorkflowDef } from "stelisjs";
import { jobWorkflow, searchWorkflow } from "../bots/workflows.ts";
import { ListScenarios } from "../commands/commands.ts";
import { ScenarioInfo } from "../events/schema.ts";

const scenariosOf = (workflow: WorkflowDef<any>) =>
  describeWorkflow(workflow).nested.map((scenario) =>
    ScenarioInfo.parse(scenario),
  );

export default defineHandler({
  trigger: ListScenarios,
  handler: async () => ({
    scenarios: scenariosOf(jobWorkflow),
    searchScenarios: scenariosOf(searchWorkflow),
  }),
});
