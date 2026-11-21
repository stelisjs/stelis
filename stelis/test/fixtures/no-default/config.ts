import { z } from "zod";
import { local, event, type StelisConfig } from "stelisjs";

const Ping = event("Ping", z.object({ at: z.number() }));

export const config = {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Ping },
} satisfies StelisConfig;
