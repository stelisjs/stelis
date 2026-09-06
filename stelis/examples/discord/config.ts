import { defineWorkflow, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

const discord = discordConnector({
  id: "team-bot",
  token: () => process.env.DISCORD_BOT_TOKEN!,
});

const channelRequests = defineWorkflow({
  name: "channel-requests",
  trigger: discord.messages({
    id: "requests",
    channels: [process.env.DISCORD_CHANNEL_ID!],
    catchUp: true,
    startFrom: "now",
  }),
  maxConcurrent: 1,
  async handler(event) {
    await discord.reply(event.payload, `Received: ${event.payload.content}`);
  },
});

const directRequests = defineWorkflow({
  name: "direct-requests",
  trigger: discord.directMessages({ id: "personal-inbox", catchUp: true }),
  async handler(event) {
    await discord.reply(event.payload, "Received your request.");
  },
});

export default {
  db: process.env.DATABASE_URL!,
  events: {},
  connectors: [discord],
  workflows: [channelRequests, directRequests],
} satisfies StelisConfig;
