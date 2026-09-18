import { DynamicBotCreated, type StelisConfig } from "stelisjs";
import base from "../dynamic-bot-project/config.ts";

export default {
  ...base,
  seedData: [
    {
      ...DynamicBotCreated.create({
        id: "seeded",
        name: "Seeded helper",
        template: "echo",
        config: { prefix: "Hi" },
      }),
      streamId: "dynamic-bot:seeded",
    },
  ],
} satisfies StelisConfig;
