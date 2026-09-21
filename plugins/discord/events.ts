import { z } from "zod";
import { event } from "stelisjs/events";
import { messagePayload } from "./schemas.js";

export const MessageReceived = event("discord.MessageReceived", messagePayload);
export const MessageSent = event("discord.MessageSent", messagePayload);

export const SettingsChanged = event(
  "discord.SettingsChanged",
  z.object({
    token: z.string().trim().min(1).meta({
      title: "Bot token",
      description:
        "Token from the Bot page in the Discord developer portal. Restart Stelis to reconnect the message listener after changing the token. DISCORD_BOT_TOKEN is used when no settings event exists.",
      writeOnly: true,
      format: "password",
    }),
  }),
);
