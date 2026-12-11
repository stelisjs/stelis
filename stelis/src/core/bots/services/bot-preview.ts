import type { BotDef } from "../definitions/bot.js";

export interface BotPreview {
  newSession: string;
}

export function previewBot(bot: BotDef): BotPreview {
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
