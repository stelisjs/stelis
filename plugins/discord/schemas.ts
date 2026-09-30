import { z } from "zod";
import { attachmentSchema } from "stelisjs/events";

export const snowflake = z.string().regex(/^\d{1,20}$/, "Expected a Discord snowflake ID.");

export const channelId = snowflake.meta({
  "x-stelis-options": { plugin: "discord", source: "channels", label: "Channel" },
});

export const messagePayload = z.object({
  messageId: snowflake,
  channelId,
  authorId: snowflake,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
});

export const remoteAttachment = z.object({
  id: snowflake,
  filename: z.string(),
  size: z.number().int().nonnegative(),
  url: z.string(),
  content_type: z.string().optional(),
});

export const importPayload = messagePayload.extend({
  remoteAttachments: remoteAttachment.array().optional(),
});
export const receivedPayload = messagePayload.extend({
  attachments: attachmentSchema.array().optional(),
});

export const discordMessage = z.object({
  attachments: remoteAttachment.array().optional(),
  id: snowflake,
  channel_id: snowflake,
  author: z.object({ id: snowflake, bot: z.boolean().optional() }),
  content: z.string(),
  timestamp: z.string(),
});

export function toTextPayload(
  message: z.infer<typeof discordMessage>,
): z.infer<typeof messagePayload> {
  return {
    messageId: message.id,
    channelId: message.channel_id,
    authorId: message.author.id,
    authorIsBot: message.author.bot ?? false,
    content: message.content,
    timestamp: message.timestamp,
  };
}

export function toPayload(message: z.infer<typeof discordMessage>): z.infer<typeof importPayload> {
  return {
    ...toTextPayload(message),
    ...(message.attachments?.length ? { remoteAttachments: message.attachments } : {}),
  };
}
