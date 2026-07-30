import { z } from "zod";
import { event } from "event-orchid";

export const Tick = event("Tick", z.object({ n: z.number() }));
