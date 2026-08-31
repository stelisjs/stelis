// A session entry whose `command` is neither a shell string nor a function.
import { z } from "zod";
import { event } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  sessionConfig: [{ types: ["implement"], command: ["work-on", "--model", "opus"] }],
};
