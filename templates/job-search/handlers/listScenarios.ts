import { defineHandler } from "stelisjs";
import { ListScenarios } from "../commands/commands.ts";
import { isBotStage, jobSearch, stageName } from "../job-search.config.ts";

export default defineHandler({
  trigger: ListScenarios,
  handler: async () => ({
    scenarios: jobSearch.scenarios.map(
      ({ id, name, description, file, stages }) => ({
        id,
        name,
        description,
        stages: stages.map(stageName),
        file,
        doing: Object.fromEntries(
          stages.filter(isBotStage).map(({ name, doing }) => [name, doing]),
        ),
      }),
    ),
  }),
});
