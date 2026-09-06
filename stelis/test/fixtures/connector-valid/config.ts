import { defineWorkflow, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

export let tokenCalls = 0;
export const discord = discordConnector({
  id: "team",
  token: () => {
    tokenCalls++;
    return "secret";
  },
});
export const messages = discord.messages({ id: "requests", channels: ["100"] });

const first = defineWorkflow({ name: "first", trigger: messages, async handler() {} });
const second = defineWorkflow({ name: "second", trigger: messages, async handler() {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  connectors: [discord],
  workflows: [first, second],
} satisfies StelisConfig;
