import { command } from "stelisjs/events";
import { z } from "zod";
import { channelId, importPayload, snowflakeId } from "./schemas.js";

export const ImportMessage = command("discord.ImportMessage", importPayload);

export const SendMessage = command(
  "discord.SendMessage",
  z.object({
    channelId,
    content: z.string().min(1).max(2000),
    replyTo: snowflakeId.optional(),
  }),
);

export const FetchMessages = command(
  "discord.FetchMessages",
  z.object({
    channelId,
    after: snowflakeId.optional(),
    limit: z.number().int().min(1).max(100).default(100),
  }),
);
