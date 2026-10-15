import { z } from "zod";
import { event } from "stelisjs";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  events: { Ping },
};
