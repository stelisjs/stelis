import { z } from "zod";
import {
  local,
  defineDynamicBotTemplate,
  shellQuote,
  type StelisConfig,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const echoTemplate = defineDynamicBotTemplate({
  name: "echo",
  configurable: { prefix: z.string().min(1), suffix: z.string().default("!") },
  state: (session) => ({ pending: session.getPendingMessages() }),
  newSession: (_session, state, config) =>
    `stelis say ${shellQuote(`${config.prefix}: ${state.pending.map((m) => m.content).join(",")}${config.suffix}`)}`,
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: {},
  dynamicBotTemplates: [echoTemplate],
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
  ],
} satisfies StelisConfig;
