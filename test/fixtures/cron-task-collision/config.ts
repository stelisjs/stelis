import { z } from "zod";
import { event, task, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));
const Reviewed = event("Reviewed", z.object({ ok: z.boolean() }));
const ReviewFailed = event("ReviewFailed", z.object({ ok: z.boolean() }));

const review = task({
  input: z.object({}),
  onSuccess: Reviewed,
  onFail: ReviewFailed,
});

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping, Reviewed, ReviewFailed },
  tasks: { review },
  crons: {
    review: { cron: "* * * * *", script: "scripts/review.ts" },
  },
} satisfies OrchidConfig;
