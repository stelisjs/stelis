// A project whose only UI is the dashboard the package ships — one `ui` entry
// pointing at a package specifier, and nothing else about it. `ORCHID_NO_DASHBOARD`
// takes the entry away again, which is the other thing the tests boot: a project
// that declares no dashboard has no dashboard and no complaint about it.
import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const IssueReady = event("IssueReady", z.object({ number: z.number() }));

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { IssueReady },
  ui: process.env.ORCHID_NO_DASHBOARD
    ? []
    : [{ port: 0, entrypoint: "event-orchid/dashboard" }],
} satisfies OrchidConfig;
