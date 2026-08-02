import { z } from "zod";
import { event } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

// A launch entry written the way it was before `command` became one shell
// string. No `satisfies OrchidConfig`: the point of the fixture is a shape the
// type no longer has.
export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  launch: [
    {
      name: "tsc",
      command: "pnpm",
      args: ["tsc", "--watch"],
      env: { NODE_OPTIONS: "--max-old-space-size=4096 --enable-source-maps" },
    },
  ],
};
