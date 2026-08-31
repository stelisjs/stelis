import { z } from "zod";
import { defineWorkflow, event, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

const first = defineWorkflow({
  name: "issueFlow",
  trigger: Ping,
  handler: async () => {},
});
const second = defineWorkflow({
  name: "issueFlow",
  trigger: Ping,
  handler: async () => {},
});

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  workflows: [first, second],
} satisfies StelisConfig;
