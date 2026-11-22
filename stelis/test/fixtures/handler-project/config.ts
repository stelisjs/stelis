import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  type StelisConfig,
} from "stelisjs";

const Hide = command("Hide", z.object({ id: z.string() }));
const Hidden = event("Hidden", z.object({ id: z.string() }));

const hide = defineHandler({
  trigger: Hide,
  handler: async (sent, { emit }) => {
    await emit(Hidden.create({ id: sent.payload.id }));
  },
});

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Hidden },
  commands: { Hide },
  handlers: [hide],
} satisfies StelisConfig;
