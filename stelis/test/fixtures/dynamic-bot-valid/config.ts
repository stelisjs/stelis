import { z } from "zod";
import {
  local,
  defineDynamicBotTemplate,
  type BotSession,
  type StelisConfig,
} from "stelisjs";

export const claude = defineDynamicBotTemplate({
  name: "claude",
  configurable: { model: z.enum(["sonnet-5", "opus-5"]) },
  newSession: (session, config) => {
    session satisfies BotSession;
    config.model satisfies "sonnet-5" | "opus-5";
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
