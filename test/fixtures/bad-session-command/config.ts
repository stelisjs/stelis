// A session entry whose `command` is neither a shell string nor a function.
import { z } from "zod";
import { event } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  sessionConfig: [{ types: ["implement"], command: ["work-on", "--model", "opus"] }],
};
