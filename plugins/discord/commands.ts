import { command } from "stelisjs/events";
import { z } from "zod";
import { messagePayload, snowflake } from "./schemas.js";

export const ImportMessage = command("discord.ImportMessage", messagePayload);

export const SendMessage = command(
  "discord.SendMessage",
  z.object({
    channelId: snowflake,
    content: z.string().min(1).max(2000),
    replyTo: snowflake.optional(),
  }),
);

export const FetchMessages = command(
  "discord.FetchMessages",
  z.object({
    channelId: snowflake,
    after: snowflake.optional(),
    limit: z.number().int().min(1).max(100).default(100),
  }),
);
