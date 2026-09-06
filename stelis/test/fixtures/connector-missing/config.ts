import { defineWorkflow, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

const discord = discordConnector({ id: "team", token: () => "secret" });
const messages = discord.messages({ id: "requests", channels: ["100"] });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  workflows: [defineWorkflow({ name: "requests", trigger: messages, async handler() {} })],
} satisfies StelisConfig;
