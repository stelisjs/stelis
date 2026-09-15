import { defineBot, type StelisConfig } from "stelisjs";

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  bots: [
    defineBot({ name: "helper", command: "true" }),
    defineBot({ name: "helper", command: "true" }),
  ],
} satisfies StelisConfig;
