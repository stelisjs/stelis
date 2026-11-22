import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  type StelisConfig,
} from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

const first = defineHandler({ trigger: Summarize, handler: async () => {} });
const second = defineHandler({ trigger: Summarize, handler: async () => {} });

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Summarized },
  commands: { Summarize },
  handlers: [first, second],
} satisfies StelisConfig;
