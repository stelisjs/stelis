// Called by an agent's end-of-turn hook to finish the session successfully.

import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface EndSessionOptions {
  chat?: string;
  task?: string;
  server?: string;
}

export async function endSession(options: EndSessionOptions = {}): Promise<void> {
  const chatId = fromEnv(options.chat, "STELIS_CHAT_ID");
  const taskId = fromEnv(options.task, "STELIS_TASK_ID");
  if (chatId === undefined || taskId === undefined) {
    throw new CliError(
      "`stelis end-session` needs --chat and --task, or STELIS_CHAT_ID and STELIS_TASK_ID in the environment.",
    );
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/done`, {
    method: "POST",
    body: { taskId },
  });
}
