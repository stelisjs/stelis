import { BotCreated, ChannelOpened, type StelisConfig } from "stelisjs";
import base from "../bot-template-project/config.ts";

export default {
  ...base,
  seedData: [
    BotCreated.create({
      id: "seeded",
      name: "Seeded helper",
      template: "echo",
      config: { prefix: "Hi" },
      avatar: "attentive-hexagon",
    }),
    ChannelOpened.create({
      channelId: "planning",
      name: "planning",
      bots: [{ bot: "seeded", notify: "mentions" }],
    }),
  ],
} satisfies StelisConfig;
