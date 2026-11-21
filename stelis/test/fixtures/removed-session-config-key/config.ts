import { local, event } from "stelisjs";
import { z } from "zod";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Ping },
  sessionConfig: [],
};
