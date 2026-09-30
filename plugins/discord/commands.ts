import { command } from "stelisjs/events";
import { z } from "zod";
import { channelId, importPayload, snowflake } from "./schemas.js";

export const ImportMessage = command("discord.ImportMessage", importPayload);

export const SendMessage = command(
  "discord.SendMessage",
  z.object({
    channelId,
    content: z.string().min(1).max(2000),
    replyTo: snowflake.optional(),
  }),
);

export const FetchMessages = command(
  "discord.FetchMessages",
  z.object({
    channelId,
    after: snowflake.optional(),
    limit: z.number().int().min(1).max(100).default(100),
  }),
);
