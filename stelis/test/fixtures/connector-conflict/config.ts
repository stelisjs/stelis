import { defineWorkflow, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

const discord = discordConnector({ id: "team", token: () => "secret" });
const one = discord.messages({ id: "requests", channels: ["100"] });
const two = discord.messages({ id: "requests", channels: ["200"] });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  connectors: [discord],
  workflows: [
    defineWorkflow({ name: "one", trigger: one, async handler() {} }),
    defineWorkflow({ name: "two", trigger: two, async handler() {} }),
  ],
} satisfies StelisConfig;
