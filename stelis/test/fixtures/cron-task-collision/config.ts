import { z } from "zod";
import { event, task, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));
const Reviewed = event("Reviewed", z.object({ ok: z.boolean() }));
const ReviewFailed = event("ReviewFailed", z.object({ ok: z.boolean() }));

const review = task({
  input: z.object({}),
  onSuccess: Reviewed,
  onFail: ReviewFailed,
});

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping, Reviewed, ReviewFailed },
  tasks: { review },
  crons: {
    review: { cron: "* * * * *", script: "scripts/review.ts" },
  },
} satisfies StelisConfig;
