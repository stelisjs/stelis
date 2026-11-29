import { command } from "stelisjs/events";
import { z } from "zod";
import {
  channelId,
  channelMessageRef,
  importPayload,
  snowflakeId,
} from "./schemas.js";

export const ImportMessage = command("discord.ImportMessage", importPayload);

export const SendMessage = command(
  "discord.SendMessage",
  z.object({
    channelId,
    content: z.string().min(1).max(2000),
    replyTo: snowflakeId.optional(),
    channelMessage: channelMessageRef.optional(),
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

export const FetchMissedMessages = command(
  "discord.FetchMissedMessages",
  z.object({ since: z.number().int().nonnegative() }),
);
