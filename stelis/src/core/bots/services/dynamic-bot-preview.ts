import {
  botMessages,
  resolveBotState,
  type BotDef,
  type BotSessionContext,
} from "../definitions/bot.js";

export interface DynamicBotPreview {
  newSession: string;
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
  const stateValues: Record<string, DynamicBotStatePreview> =
    Object.create(null);
  const sources = new WeakMap<object, DynamicBotStatePreview>();
  const sample = (source: DynamicBotStatePreview) => {
    const result = botMessages(messages);
    sources.set(result, source);
    return result;
  };
  const context: BotSessionContext = {
    chatId: "{{chatId}}",
    runId: "{{runId}}",
    botName: bot.name,
    stelisUrl,
    message: messages[0]!,
    history: async () => sample({ source: "history" }),
    getPendingMessages: () => sample({ source: "pendingMessages" }),
    getMessages: ({ withinMs }) =>
      sample({ source: "recentMessages", withinMs }),
  };
  const state = await resolveBotState(bot, context);
  for (const [key, value] of Object.entries(state)) {
    stateVariables.add(key);
    const source =
      value !== null && typeof value === "object"
        ? sources.get(value)
        : undefined;
    stateValues[key] = source ?? { value: previewText(value) };
  }
  const session = { ...context, prompt: "{{newSessionPrompt}}" };
  const cli = bot.newSession;
  const newSession =
    typeof cli === "function" ? cli(session, state, bot.config) : cli;
  if (typeof newSession !== "string") {
    throw new TypeError(`Bot "${bot.name}" CLI must return a shell string.`);
  }
  return {
    newSession,
    stateVariables: [...stateVariables].sort(),
    stateValues,
    ...(typeof bot.cwd === "string" ? { cwd: bot.cwd } : {}),
  };
}

function previewText(value: unknown): string {
  try {
    return typeof value === "string"
      ? value
      : (JSON.stringify(value) ?? String(value));
  } catch {
    return String(value);
  }
}
