import { z } from "zod";
import { defineWorkflow, event, cron, type StelisConfig } from "stelisjs";

const First = event("First", z.object({ value: z.string() }));
const Second = event("Second", z.object({ count: z.number() }));

defineWorkflow({
  name: "single",
  trigger: First,
  async handler(event) {
    const value: string = event.payload.value;
    // @ts-expect-error A single trigger must retain its exact payload type.
    const count: number = event.payload.count;
  },
});

const combined = defineWorkflow({
  name: "combined",
  trigger: [First, Second, cron("* * * * *")],
  concurrency: { limit: 1, onOverlap: "restart" },
  async handler(event) {
    const payload:
      | { value: string }
      | { count: number }
      | { workflow: string; expression: string; scheduledAt: string } = event.payload;
    // @ts-expect-error An array must infer a payload union rather than any.
    const invalid: boolean = event.payload;
    if (First.is(event)) {
      const value: string = event.payload.value;
    }
  },
});

export default {
  db: "postgres://localhost/stelis",
  events: { First, Second },
  workflows: [combined],
} satisfies StelisConfig;
