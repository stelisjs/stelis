import { defineBot, type StelisConfig } from "stelisjs";

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  bots: [
    defineBot({ name: "helper", newSessionCli: "true" }),
    defineBot({ name: "helper", newSessionCli: "true" }),
  ],
} satisfies StelisConfig;
