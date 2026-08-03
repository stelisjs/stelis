import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  sessionConfig: [
    { types: ["implement", "review"], cwd: "../the-repo", command: "work-on" },
    { types: ["review"], cwd: "../the-docs", command: "review-with" },
  ],
} satisfies OrchidConfig;
