import { z } from "zod";
import { local, defineBot, event, type StelisConfig } from "stelisjs";

const Done = event("Done", z.object({}));
const Undone = event("Undone", z.object({}));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Done, Undone },
  bots: [
    defineBot({ id: "first", name: "helper", newSession: "true" }),
    defineBot({ id: "second", name: "helper", newSession: "true" }),
  ],
} satisfies StelisConfig;
