import { z } from "zod";
import { defineWorkflow, event, type OrchidConfig } from "event-orchid";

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
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  workflows: [first, second],
} satisfies OrchidConfig;
