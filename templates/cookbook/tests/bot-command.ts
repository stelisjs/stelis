import {
  resolveBotState,
  renderBotPrompt,
  type BotDef,
  type BotSessionContext,
  type ChatMessage,
} from "stelisjs";

export async function botCommand(bot: BotDef, context: BotSessionContext): Promise<string> {
  const state = await resolveBotState(bot, context);
  const session = {
    ...context,
    prompt: renderBotPrompt(
      bot,
      context.chatId,
      context.taskId,
      state,
      context.sessions.length > 0 && bot.reopenSession !== undefined,
    ),
  };
  const cli =
    context.sessions.length > 0 ? (bot.reopenSession?.command ?? bot.newSession) : bot.newSession;
  return typeof cli === "function" ? cli(session, state) : cli;
}

export function messageQuery(
  pending: ChatMessage[],
  recent: ChatMessage[] = [],
): BotSessionContext["getPendingMessages"] {
  return () => {
    const messages = [...recent, ...pending];
    return Object.defineProperty(messages, "toString", {
      value: () =>
        JSON.stringify(
          messages.map(({ messageId, from, content }) => ({ messageId, from, content })),
        ),
    });
  };
}
