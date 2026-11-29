import type { BotDef } from "../definitions/bot.js";

export interface DynamicBotPreview {
  newSession: string;
}

export function previewDynamicBot(bot: BotDef): DynamicBotPreview {
  const session = {
    prompt: "{{prompt}}",
    runId: "{{runId}}",
    channelId: "{{channelId}}",
    mcpTools: bot.mcpTools,
  };
  const cli = bot.newSession;
  const newSession = typeof cli === "function" ? cli(session, bot.config) : cli;
  if (typeof newSession !== "string") {
    throw new TypeError(`Bot "${bot.name}" CLI must return a shell string.`);
  }
  return { newSession };
}
