import { z } from "zod";
import { attachmentSchema } from "stelisjs/events";

export const snowflakeId = z
  .string()
  .regex(/^\d{1,20}$/, "Expected a Discord snowflake ID.");

export const channelOptions = {
  plugin: "discord",
  source: "channels",
  label: "Channel",
};
export const botOptions = { plugin: "stelis", source: "bots", label: "Bot" };

export const channelId = snowflakeId.meta({
  "x-stelis-options": channelOptions,
});

export const messagePayload = z.object({
  messageId: snowflakeId,
  channelId,
  authorId: snowflakeId,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
  replyTo: snowflakeId.optional(),
});

export const remoteAttachment = z.object({
  id: snowflakeId,
  filename: z.string(),
  size: z.number().int().nonnegative(),
  url: z.string(),
  content_type: z.string().optional(),
});

export const importPayload = z.object({
  messageId: snowflakeId,
  channelId,
  authorId: snowflakeId,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
  replyTo: snowflakeId.optional(),
  remoteAttachments: remoteAttachment.array().optional(),
});
export const receivedPayload = z.object({
  messageId: snowflakeId,
  channelId,
  authorId: snowflakeId,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
  replyTo: snowflakeId.optional(),
  attachments: attachmentSchema.array().optional(),
});

export const channelMessageRef = z.object({
  bot: z.string(),
  channelId: z.string(),
  messageId: z.string(),
  threadId: z.string().optional(),
});

export const sentPayload = z.object({
  messageId: snowflakeId,
  channelId,
  authorId: snowflakeId,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
  replyTo: snowflakeId.optional(),
  channelMessage: channelMessageRef.optional(),
});

export const discordMessage = z.object({
  attachments: remoteAttachment.array().optional(),
  id: snowflakeId,
  channel_id: snowflakeId,
  author: z.object({ id: snowflakeId, bot: z.boolean().optional() }),
  content: z.string(),
  timestamp: z.string(),
  message_reference: z.object({ message_id: snowflakeId.optional() }).nullish(),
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
    ...(message.message_reference?.message_id
      ? { replyTo: message.message_reference.message_id }
      : {}),
  };
}

export function toPayload(
  message: z.infer<typeof discordMessage>,
): z.infer<typeof importPayload> {
  return {
    ...toTextPayload(message),
    ...(message.attachments?.length
      ? { remoteAttachments: message.attachments }
      : {}),
  };
}
