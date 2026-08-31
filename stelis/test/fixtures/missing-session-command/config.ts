// A session entry with no `command`: there is nothing to run the task with.
import { z } from "zod";
import { event } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  sessionConfig: [{ types: ["implement"] }],
};
