import type { StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

const first = discordConnector({ id: "team", token: () => "one" });
const second = discordConnector({ id: "team", token: () => "two" });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  connectors: [first, second],
} satisfies StelisConfig;
