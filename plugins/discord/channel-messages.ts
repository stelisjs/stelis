import type { API } from "@discordjs/core";
import { discordMessage, toPayload } from "./schemas.js";

export async function fetchChannelMessages(
  api: API,
  channelId: string,
  query: { after?: string; limit: number },
  signal: AbortSignal,
): Promise<ReturnType<typeof toPayload>[]> {
  const response = await api.channels.getMessages(channelId, query, { signal });
  return discordMessage
    .array()
    .parse(response)
    .sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))
    .map(toPayload);
}
