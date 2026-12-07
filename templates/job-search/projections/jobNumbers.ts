import { projection } from "stelisjs/events";
import { JobAdFound } from "../events/events.ts";

export const jobNumbers = projection([JobAdFound], {
  initial: () => ({ last: 0 }),
  reduce: ({ last }, event) => ({
    last: JobAdFound.is(event) ? Math.max(last, event.payload.jobNum) : last,
  }),
});
