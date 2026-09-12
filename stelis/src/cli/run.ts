// `stelis run`: a scripted bot session starting one of its tools. Sends the
// command through the chat and prints the workflow id for the HTTP wait endpoint.

import { parseData } from "./complete.js";
import { ApiError, CliError, request, resolveBaseUrl } from "./shared.js";

export interface RunOptions {
  input?: string;
  chat?: string;
  task?: string;
  server?: string;
}

const USAGE = "stelis run <workflow> --input '{...}' [--chat <id>]";

export async function run(workflow: string | undefined, options: RunOptions = {}): Promise<void> {
  const tool = workflow?.trim();
  if (tool === undefined || tool === "") throw new CliError(`Usage: ${USAGE}`);
  const chatId = fromEnv(options.chat, "STELIS_CHAT_ID");
  const taskId = fromEnv(options.task, "STELIS_TASK_ID");
  if (chatId === undefined || taskId === undefined) {
    throw new CliError(
      "`stelis run` starts a tool from a bot session: it needs --chat <id> and --task <id>, " +
        "or STELIS_CHAT_ID and STELIS_TASK_ID in the environment.",
    );
  }
  const input = parseData(options.input);

  const baseUrl = await resolveBaseUrl(options.server);
  let started: { commandId: string; workflowId: string } | undefined;
  try {
    started = await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/tools`, {
      method: "POST",
      body: { taskId, tool, input },
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === "invalid_tool_input") {
      throw new CliError([err.message, ...issueLines(err.details)].join("\n"));
    }
    throw err;
  }
  if (started === undefined) throw new CliError("The server started the tool without naming its workflow.");

  console.log(started.workflowId);
}

function issueLines(details: unknown): string[] {
  if (!Array.isArray(details)) return [];
  return details.map((issue) => {
    const { path, message } = issue as { path?: unknown[]; message?: string };
    const field = Array.isArray(path) && path.length > 0 ? path.join(".") : "(whole input)";
    return `  ${field}: ${message ?? "invalid"}`;
  });
}

function fromEnv(flag: string | undefined, name: string): string | undefined {
  const value = flag ?? process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}
