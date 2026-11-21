import { z } from "zod";
import { local, event, type StelisConfig } from "stelisjs";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Ping },
  processManagers: {
    unscheduled: {
      trigger: [],
      concurrency: { limit: 1, onOverlap: "queue" },
      handler: async () => {},
    },
  },
} satisfies StelisConfig;
