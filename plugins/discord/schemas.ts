import { z } from "zod";

export const snowflake = z.string().regex(/^\d{1,20}$/, "Expected a Discord snowflake ID.");

export const messagePayload = z.object({
  messageId: snowflake,
  channelId: snowflake,
  authorId: snowflake,
  authorIsBot: z.boolean(),
  content: z.string(),
  timestamp: z.string(),
});

export const discordMessage = z.object({
  id: snowflake,
  channel_id: snowflake,
  author: z.object({ id: snowflake, bot: z.boolean().optional() }),
  content: z.string(),
  timestamp: z.string(),
});

export function toPayload(message: z.infer<typeof discordMessage>): z.infer<typeof messagePayload> {
  return {
    messageId: message.id,
    channelId: message.channel_id,
    authorId: message.author.id,
    authorIsBot: message.author.bot ?? false,
    content: message.content,
    timestamp: message.timestamp,
  };
}
