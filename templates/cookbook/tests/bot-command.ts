import { resolveBotState, renderBotPrompt, type BotDef, type BotSessionContext } from "stelisjs";

export async function botCommand(bot: BotDef, context: BotSessionContext): Promise<string> {
  const state = await resolveBotState(bot, context);
  const session = {
    ...context,
    prompt: renderBotPrompt(bot, context.chatId, context.taskId, state),
  };
  const cli =
    context.sessions.length > 0 ? (bot.reopenSession?.command ?? bot.newSession) : bot.newSession;
  return typeof cli === "function" ? cli(session, state) : cli;
}
