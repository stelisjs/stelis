import { BOT } from "./chat.ts";

export async function openBookChat(url: string, bot = BOT): Promise<string> {
  const firstChat = async () => {
    const response = await fetch(`${url}/api/chats?bot=${encodeURIComponent(bot)}`);
    if (!response.ok) throw new Error(`Could not list chats: ${response.status}`);
    // The API lists chats in the same opening order as the event log.
    const { chats } = (await response.json()) as {
      chats: { chatId: string; channel: { kind: string } }[];
    };
    return chats.find((chat) => chat.channel.kind === "api")?.chatId;
  };
  const existing = await firstChat();
  if (existing) return existing;
  const response = await fetch(`${url}/api/bots/${encodeURIComponent(bot)}/chats`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(`Could not open chat: ${response.status}`);
  // Another browser may have opened the first chat while our request was in flight.
  const chatId = await firstChat();
  if (!chatId) throw new Error("The opened cookbook chat is unavailable.");
  return chatId;
}
