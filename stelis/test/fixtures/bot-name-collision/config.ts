import { z } from "zod";
import { defineBot, event, task, type StelisConfig } from "stelisjs";

const Done = event("Done", z.object({}));
const Undone = event("Undone", z.object({}));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Done, Undone },
  tasks: { helper: task({ input: z.object({}), onSuccess: Done, onFail: Undone }) },
  bots: [
    defineBot({ id: "first", name: "helper", newSession: "true" }),
    defineBot({ id: "second", name: "helper", newSession: "true" }),
  ],
} satisfies StelisConfig;
