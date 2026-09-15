// `stelis say`: a bot session's message into its chat; with `--wait`, the next
// message from the user; with `--done`, the end of the session.

import type { ChatMessage } from "../bots/bot.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface SayOptions {
  // Defaults to `STELIS_CHAT_ID`, which the session host sets.
  chat?: string;
  // Defaults to `STELIS_TASK_ID`.
  task?: string;
  wait?: boolean;
  done?: boolean;
  server?: string;
}

const USAGE = 'stelis say [--chat <id>] [--wait | --done] "text"';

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
  if (text === undefined && options.wait !== true && options.done !== true) {
    throw new CliError(`Nothing to say. Usage: ${USAGE}`);
  }
  if (options.wait === true && options.done === true) {
    throw new CliError(
      `--wait listens for the next message and --done ends the session; pick one. Usage: ${USAGE}`,
    );
  }

  const baseUrl = await resolveBaseUrl(options.server);
  if (text !== undefined || options.done === true) {
    await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/say`, {
      method: "POST",
      body: {
        taskId,
        ...(text === undefined ? {} : { content: text }),
        ...(options.done === true ? { done: true } : {}),
      },
    });
  }
  if (options.wait !== true) return;

  const message = await nextUserMessage(baseUrl, chatId, taskId);
  console.log(formatIncoming(message));
}

// Re-enters on `{ pending }` until a user message arrives for this session.
export async function nextUserMessage(
  baseUrl: string,
  chatId: string,
  taskId: string,
): Promise<ChatMessage> {
  const path = `/api/chats/${encodeURIComponent(chatId)}/wait?from=user&taskId=${encodeURIComponent(taskId)}`;
  for (;;) {
    const body = await request<{ message: ChatMessage } | { pending: true }>(baseUrl, path);
    if (body !== undefined && "message" in body) return body.message;
  }
}

// The author's name when a connection supplied one, so the session knows who
// is speaking in a channel.
export function formatIncoming(message: ChatMessage): string {
  const who = message.author?.name ?? message.author?.id;
  return who === undefined ? message.content : `${who}: ${message.content}`;
}

function fromEnv(flag: string | undefined, name: string): string | undefined {
  const value = flag ?? process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}
