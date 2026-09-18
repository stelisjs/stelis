import { defineBot, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

const discord = discordConnector({ id: "team", token: () => "secret" });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  bots: [
    defineBot({
      id: "helper",
      name: "helper",
      newSession: "true",
      connections: [discord.directMessages({ id: "inbox" })],
    }),
  ],
} satisfies StelisConfig;
