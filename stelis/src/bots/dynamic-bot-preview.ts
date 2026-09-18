import { botMessages, resolveBotState, type BotDef, type BotSessionContext } from "./bot.js";

export interface DynamicBotPreview {
  newSession: string;
  reopenSession: string | null;
  stateVariables: string[];
  stateValues: Record<string, DynamicBotStatePreview>;
  cwd?: string;
}

export type DynamicBotStatePreview =
  | { value: string }
  | { source: "pendingMessages" }
  | { source: "history" }
  | { source: "recentMessages"; withinMs: number };

export async function previewDynamicBot(
  bot: BotDef,
  stelisUrl: string,
): Promise<DynamicBotPreview> {
  const messages = botMessages([
    {
      chatId: "{{chatId}}",
      messageId: "{{messageId}}",
      from: "user",
      content: "[Example user message]",
      at: new Date().toISOString(),
    },
  ]);
  const stateVariables = new Set<string>();
  const stateValues: Record<string, DynamicBotStatePreview> = Object.create(null);
  const command = async (reopen: boolean) => {
    const sources = new WeakMap<object, DynamicBotStatePreview>();
    const sample = (source: DynamicBotStatePreview) => {
      const result = botMessages(messages);
      sources.set(result, source);
      return result;
    };
    const context: BotSessionContext = {
      chatId: "{{chatId}}",
      taskId: "{{taskId}}",
      botName: bot.name,
      stelisUrl,
      message: messages[0]!,
      sessions: reopen ? ["{{resumeSessionId}}"] : [],
      history: async () => sample({ source: "history" }),
      getPendingMessages: () => sample({ source: "pendingMessages" }),
      getMessages: ({ withinMs }) => sample({ source: "recentMessages", withinMs }),
    };
    const state = await resolveBotState(bot, context);
    for (const [key, value] of Object.entries(state)) {
      stateVariables.add(key);
      // Prefer the fresh-session value for fields present in both modes.
      if (Object.hasOwn(stateValues, key)) continue;
      const source = value !== null && typeof value === "object" ? sources.get(value) : undefined;
      if (source) stateValues[key] = source;
      else {
        let text: string;
        try {
          text = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
        } catch {
          text = String(value);
        }
        stateValues[key] = { value: text };
      }
    }
    const session = {
      ...context,
      // Display references to the editable prompts, including Stelis's appended
      // instructions, instead of embedding their full session-time contents.
      prompt: reopen ? "{{reopenedSessionPrompt}}" : "{{newSessionPrompt}}",
    };
    const cli = reopen ? bot.reopenSession!.command : bot.newSession;
    const result = typeof cli === "function" ? cli(session, state) : cli;
    if (typeof result !== "string")
      throw new TypeError(`Bot "${bot.name}" CLI must return a shell string.`);
    return result;
  };
  return {
    newSession: await command(false),
    reopenSession: bot.reopenSession ? await command(true) : null,
    stateVariables: [...stateVariables].sort(),
    stateValues,
    ...(bot.cwd === undefined ? {} : { cwd: bot.cwd }),
  };
}
