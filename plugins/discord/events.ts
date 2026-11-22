import { z } from "zod";
import { attachmentSchema, event } from "stelisjs/events";
import {
  botOptions,
  channelId,
  channelOptions,
  messagePayload,
  receivedPayload,
  snowflakeId,
} from "./schemas.js";

export const MessageReceived = event(
  "discord.MessageReceived",
  receivedPayload,
);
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

export const SettingsChanged = event(
  "discord.SettingsChanged",
  z.object({
    channelId: snowflakeId
      .meta({
        title: "Channel",
        description:
          "Messages people post in this channel are sent to the bot, including those posted while Stelis was stopped.",
        "x-stelis-options": channelOptions,
      })
      .optional(),
    bot: z
      .string()
      .min(1)
      .meta({
        title: "Bot",
        description: "The bot that receives messages from the channel.",
        "x-stelis-options": botOptions,
      })
      .optional(),
    replyChannelId: snowflakeId
      .meta({
        title: "Reply channel",
        description:
          "Every message the bot sends in its chat is posted to this channel. Messages over 2000 characters are not posted.",
        "x-stelis-options": channelOptions,
      })
      .optional(),
  }),
);
