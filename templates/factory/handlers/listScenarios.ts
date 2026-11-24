import { defineHandler } from "stelisjs";
import { ListScenarios } from "../commands/commands.ts";
import { factory } from "../factory.config.ts";

export default defineHandler({
  trigger: ListScenarios,
  handler: async () => ({
    scenarios: factory.scenarios.map(({ id, name, description }) => ({
      id,
      name,
      description,
    })),
  }),
});
