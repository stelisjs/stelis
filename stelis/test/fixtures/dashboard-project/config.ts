import { z } from "zod";
import { event, type StelisConfig } from "stelisjs";

const IssueReady = event("IssueReady", z.object({ number: z.number() }));

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { IssueReady },
  ui: process.env.STELIS_NO_DASHBOARD ? [] : [{ port: 0, entrypoint: "stelisjs/dashboard" }],
} satisfies StelisConfig;
