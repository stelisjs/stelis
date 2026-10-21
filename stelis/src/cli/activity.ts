import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface ActivityOptions {
  chat?: string;
  run?: string;
  clear?: boolean;
  fromHook?: boolean;
  server?: string;
  stdin?: NodeJS.ReadableStream;
}

const USAGE = 'stelis activity [--chat <id>] [--clear | --from-hook] "text"';

export async function activity(
  text: string | undefined,
  options: ActivityOptions = {},
): Promise<void> {
  const chatId = fromEnv(options.chat, "STELIS_CHAT_ID");
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (chatId === undefined || runId === undefined) {
    throw new CliError(
      `\`stelis activity\` reports for a session: --chat and --run, or STELIS_CHAT_ID and STELIS_RUN_ID in the environment. Usage: ${USAGE}`,
    );
  }
  let status: string | undefined;
  if (options.fromHook === true) {
    const hook = await readHook(options.stdin ?? process.stdin);
    if (hook === undefined) return;
    status = hook.text;
  } else if (options.clear === true) {
    if (text !== undefined) throw new CliError(`--clear takes no text. Usage: ${USAGE}`);
  } else if (text === undefined || text.trim() === "") {
    throw new CliError(`Nothing to show. Usage: ${USAGE}`);
  } else {
    status = text.trim();
  }

  const baseUrl = await resolveBaseUrl(options.server);
  await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/activity`, {
    method: "POST",
    body: { runId, ...(status === undefined ? {} : { text: status }) },
  });
}

interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: unknown;
  cwd?: string;
}

async function readHook(stdin: NodeJS.ReadableStream): Promise<{ text?: string } | undefined> {
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  let hook: HookInput;
  try {
    hook = JSON.parse(raw) as HookInput;
  } catch {
    throw new CliError(
      "`stelis activity --from-hook` expects a Claude Code hook as JSON on stdin.",
    );
  }
  if (hook.hook_event_name === "PostToolUse") return {};
  if (hook.hook_event_name !== "PreToolUse" || typeof hook.tool_name !== "string") return undefined;
  return { text: describeToolCall(hook.tool_name, hook.tool_input, hook.cwd) };
}

const DETAIL_KEYS = ["command", "file_path", "pattern", "query", "url", "description", "path"];
const DETAIL_LIMIT = 80;

export function describeToolCall(tool: string, input: unknown, cwd?: string): string {
  const name = tool.replace(/^mcp__.+?__/, "");
  if (input === null || typeof input !== "object") return name;
  const fields = input as Record<string, unknown>;
  const key = DETAIL_KEYS.find((candidate) => {
    const value = fields[candidate];
    return typeof value === "string" && value.trim() !== "";
  });
  if (key === undefined) return name;
  let detail = (fields[key] as string).replace(/\s+/g, " ").trim();
  if (cwd !== undefined && detail.startsWith(`${cwd}/`)) detail = detail.slice(cwd.length + 1);
  if (detail.length > DETAIL_LIMIT) detail = `${detail.slice(0, DETAIL_LIMIT - 1)}…`;
  return `${name}: ${detail}`;
}
