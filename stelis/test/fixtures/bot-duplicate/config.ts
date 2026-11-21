import { local, defineBot, type StelisConfig } from "stelisjs";

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: {},
  bots: [
    defineBot({ id: "helper", name: "helper", newSession: "true" }),
    defineBot({ id: "helper", name: "helper", newSession: "true" }),
  ],
} satisfies StelisConfig;
