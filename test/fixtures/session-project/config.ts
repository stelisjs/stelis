import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  sessionConfig: [
    {
      types: ["implement"],
      cwd: "../the-repo",
      maxConcurrent: 3,
      command: "work-on --model opus",
      reopen: "resume-work-on",
    },
    { types: ["write-docs"], command: "write-docs-for" },
    {
      types: ["review"],
      command: ({ input }) => `review-with --model ${String(input.model ?? "sonnet")}`,
    },
  ],
} satisfies OrchidConfig;
