// A session entry with no `command`: there is nothing to run the task with.
import { z } from "zod";
import { event } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  sessionConfig: [{ types: ["implement"] }],
};
