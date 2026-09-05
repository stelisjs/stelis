import { z } from "zod";
import { command, defineHandler, event, type StelisConfig } from "stelisjs";

const Hide = command("Hide", z.object({ id: z.string() }));
const Hidden = event("Hidden", z.object({ id: z.string() }));

const hide = defineHandler({
  trigger: Hide,
  handler: async (sent, { emit }) => {
    await emit(Hidden.create({ id: sent.payload.id }));
  },
});

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Hidden },
  commands: { Hide },
  handlers: [hide],
  emitFromUi: false,
} satisfies StelisConfig;
