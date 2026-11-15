import { z } from "zod";
import { attachmentSchema, event } from "stelisjs/events";
import { channelId, messagePayload, receivedPayload, snowflakeId } from "./schemas.js";

export const MessageReceived = event("discord.MessageReceived", receivedPayload);
export const MissedMessagesReceived = event(
  "discord.MissedMessagesReceived",
  z.object({
    channelId,
    messages: receivedPayload.array().min(1),
    content: z.string(),
    attachments: attachmentSchema.array().optional(),
  }),
);
export const MessageImportFailed = event(
  "discord.MessageImportFailed",
  z.object({
    messageId: snowflakeId,
    channelId,
    attachmentId: snowflakeId.optional(),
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
