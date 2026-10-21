import {
  resolveBotState,
  renderBotPrompt,
  type BotChatMessage,
  type BotDef,
  type BotSessionContext,
} from "stelisjs";

export async function botCommand(bot: BotDef, context: BotSessionContext): Promise<string> {
  const state = await resolveBotState(bot, context);
  const session = {
    ...context,
    prompt: renderBotPrompt(
      bot,
      context.chatId,
      context.runId,
      state,
      context.sessions.length > 0 && bot.reopenSession !== undefined,
    ),
  };
  const cli =
    context.sessions.length > 0 ? (bot.reopenSession?.command ?? bot.newSession) : bot.newSession;
  return typeof cli === "function" ? cli(session, state, bot.config) : cli;
}

export function messageQuery(
  pending: BotChatMessage[],
  recent: BotChatMessage[] = [],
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
