import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  launch: [
    { name: "worker", command: "sleep", args: ["1"] },
    { name: "worker", command: "sleep", args: ["2"] },
  ],
} satisfies OrchidConfig;
