import { z } from "zod";
import {
  local,
  defineProcessManager,
  event,
  cron,
  type StelisConfig,
} from "stelisjs";

const First = event("First", z.object({ value: z.string() }));
const Second = event("Second", z.object({ count: z.number() }));

defineProcessManager({
  trigger: First,
  async handler(event) {
    event.payload.value satisfies string;
    // @ts-expect-error A single trigger must retain its exact payload type.
    event.payload.count satisfies number;
  },
});

const combined = defineProcessManager({
  trigger: [First, Second, cron("* * * * *")],
  concurrency: { limit: 1, onOverlap: "restart" },
  async handler(event) {
    event.payload satisfies
      | { value: string }
      | { count: number }
      | { processManager: string; expression: string; scheduledAt: string };
    // @ts-expect-error An array must infer a payload union rather than any.
    event.payload satisfies boolean;
    if (First.is(event)) {
      event.payload.value satisfies string;
    }
  },
});

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: { First, Second },
  processManagers: { combined },
} satisfies StelisConfig;
