import { z } from "zod";
import {
  local,
  defineDynamicBotTemplate,
  type ChatMessage,
  type StelisConfig,
} from "stelisjs";

export const claude = defineDynamicBotTemplate({
  name: "claude",
  configurable: { model: z.enum(["sonnet-5", "opus-5"]) },
  state: (session) => ({
    pending: Promise.resolve(session.getPendingMessages()),
  }),
  newSession: (_session, state, config) => {
    config.model satisfies "sonnet-5" | "opus-5";
    state.pending satisfies ChatMessage[];
    // @ts-expect-error Only declared settings are available.
    config.missing;
    return `claude --model ${config.model}`;
  },
});

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  dynamicBotTemplates: [
    claude,
    { name: "codex", configurable: { model: z.string() }, newSession: "codex" },
  ],
} satisfies StelisConfig;
