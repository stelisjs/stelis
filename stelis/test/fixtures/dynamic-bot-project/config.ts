import { z } from "zod";
import { defineDynamicBotTemplate, shellQuote, type StelisConfig } from "stelisjs";

const echoTemplate = defineDynamicBotTemplate({
  name: "echo",
  configurable: { prefix: z.string().min(1), suffix: z.string().default("!") },
  state: (session) => ({ pending: session.getPendingMessages() }),
  newSession: (_session, state, config) =>
    `stelis say ${shellQuote(`${config.prefix}: ${state.pending.map((m) => m.content).join(",")}${config.suffix}`)}`,
  reopenSession: {
    withinMs: 60_000,
    command: (session, state, config) =>
      `stelis say ${shellQuote(`${config.prefix} resumed ${session.sessions[0]}: ${state.pending.map((m) => m.content).join(",")}${config.suffix}`)}`,
  },
});

export default {
  db: process.env.DATABASE_URL!,
  port: Number(process.env.STELIS_PORT ?? 0),
  events: {},
  dynamicBotTemplates: [echoTemplate],
} satisfies StelisConfig;
