// `stelis say`: a bot session's message into its chat; with `--wait`, the next
// message from the user.

import type { BotChatMessage } from "../bots/bot.js";
import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface SayOptions {
  // Defaults to `STELIS_CHAT_ID`, which the session host sets.
  chat?: string;
  // Defaults to `STELIS_TASK_ID`.
  task?: string;
  wait?: boolean;
  server?: string;
}

const USAGE = 'stelis say [--chat <id>] [--wait] "text"';

export async function say(text: string | undefined, options: SayOptions = {}): Promise<void> {
  const chatId = fromEnv(options.chat, "STELIS_CHAT_ID");
  const taskId = fromEnv(options.task, "STELIS_TASK_ID");
  if (chatId === undefined) {
    throw new CliError(
      `\`stelis say\` needs the chat: --chat <id>, or STELIS_CHAT_ID in the environment. Usage: ${USAGE}`,
    );
  }
  if (taskId === undefined) {
    throw new CliError(
      `\`stelis say\` speaks for a session: --task <id>, or STELIS_TASK_ID in the environment.`,
    );
  }
  if (text === undefined && options.wait !== true) {
    throw new CliError(`Nothing to say. Usage: ${USAGE}`);
  }

  const baseUrl = await resolveBaseUrl(options.server);
  if (text !== undefined) {
    await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/say`, {
      method: "POST",
      body: { taskId, content: text },
    });
  }
  if (options.wait !== true) return;

  const message = await nextUserMessage(baseUrl, chatId, taskId);
  console.log(message.attachments?.length ? JSON.stringify(message) : message.content);
}

// Re-enters on `{ pending }` until a user message arrives for this session.
export async function nextUserMessage(
  baseUrl: string,
  chatId: string,
  taskId: string,
): Promise<BotChatMessage> {
  const path = `/api/chats/${encodeURIComponent(chatId)}/wait?from=user&taskId=${encodeURIComponent(taskId)}`;
  for (;;) {
    const body = await request<{ message: BotChatMessage } | { pending: true }>(baseUrl, path);
    if (body !== undefined && "message" in body) return body.message;
  }
}
