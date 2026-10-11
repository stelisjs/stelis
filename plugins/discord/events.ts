import { z } from "zod";
import { attachmentSchema, event, secret } from "stelisjs/events";
import { messagePayload, receivedPayload, snowflake } from "./schemas.js";

export const MessageReceived = event("discord.MessageReceived", receivedPayload);
export const MissedMessagesReceived = event(
  "discord.MissedMessagesReceived",
  z.object({
    channelId: snowflake,
    messages: receivedPayload.array().min(1),
    content: z.string(),
    attachments: attachmentSchema.array().optional(),
  }),
);
export const MessageImportFailed = event(
  "discord.MessageImportFailed",
  z.object({
    messageId: snowflake,
    channelId: snowflake,
    attachmentId: snowflake.optional(),
    reason: z.enum([
      "too_many_files",
      "file_too_large",
      "invalid_url",
      "missing_file",
      "refresh_failed",
      "redirect",
      "download_failed",
      "timeout",
      "storage_failed",
    ]),
  }),
);
export const MessageSent = event("discord.MessageSent", messagePayload);

export const SettingsChanged = event(
  "discord.SettingsChanged",
  z.object({
    token: secret("discord.token")
      .trim()
      .min(1)
      .meta({
        title: "Bot token",
        description: [
          "Use the bot token, not the application public key.",
          "",
          "1. Open the [Discord developer portal](https://discord.com/developers/applications) and select your application.",
          "2. Click Bot in the left sidebar.",
          "3. Under Build-a-Bot → Token, click Reset Token if the token is not visible. Confirm and enter your two-factor authentication code if requested.",
          "4. Copy the new token into this field and save.",
          "",
          "Discord only reveals the token once. Resetting it invalidates the previous token, so update any other services using it too.",
        ].join("\n"),
      }),
  }),
);
