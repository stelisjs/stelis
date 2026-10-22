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
  const chat = `/api/chats/${encodeURIComponent(chatId)}`;
  if (options.fromHook === true) {
    const call = toolCallFromHook(await readHook(options.stdin ?? process.stdin));
    if (call === undefined) return;
    const baseUrl = await resolveBaseUrl(options.server);
    const path =
      call.phase === "started"
        ? `${chat}/tool-calls`
        : `${chat}/tool-calls/${encodeURIComponent(call.callId)}/finished`;
    await request(baseUrl, path, { method: "POST", body: { runId, ...call.body } });
    return;
  }

  let status: string | undefined;
  if (options.clear === true) {
    if (text !== undefined) throw new CliError(`--clear takes no text. Usage: ${USAGE}`);
  } else if (text === undefined || text.trim() === "") {
    throw new CliError(`Nothing to show. Usage: ${USAGE}`);
  } else {
    status = text.trim();
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(baseUrl, `${chat}/activity`, {
    method: "POST",
    body: { runId, ...(status === undefined ? {} : { text: status }) },
  });
}

interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_use_id?: string;
  tool_response?: unknown;
  error?: string;
  duration_ms?: number;
  cwd?: string;
}

export type HookToolCall =
  | {
      phase: "started";
      callId: string;
      body: { callId: string; tool: string; summary: string; input?: Record<string, unknown> };
    }
  | {
      phase: "finished";
      callId: string;
      body: { output?: string; error?: string; durationMs?: number };
    };

async function readHook(stdin: NodeJS.ReadableStream): Promise<HookInput> {
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  try {
    return JSON.parse(raw) as HookInput;
  } catch {
    throw new CliError(
      "`stelis activity --from-hook` expects a Claude Code hook as JSON on stdin.",
    );
  }
}

export function toolCallFromHook(hook: HookInput): HookToolCall | undefined {
  if (typeof hook.tool_name !== "string" || typeof hook.tool_use_id !== "string") return undefined;
  const callId = hook.tool_use_id;
  const durationMs = typeof hook.duration_ms === "number" ? { durationMs: hook.duration_ms } : {};
  switch (hook.hook_event_name) {
    case "PreToolUse":
      return {
        phase: "started",
        callId,
        body: {
          callId,
          tool: hook.tool_name,
          summary: describeToolCall(hook.tool_name, hook.tool_input, hook.cwd),
          ...(isRecord(hook.tool_input) ? { input: hook.tool_input } : {}),
        },
      };
    case "PostToolUse": {
      const output = clip(renderOutput(hook.tool_response));
      return {
        phase: "finished",
        callId,
        body: { ...(output === undefined ? {} : { output }), ...durationMs },
      };
    }
    case "PostToolUseFailure":
      return {
        phase: "finished",
        callId,
        body: { error: clip(hook.error) ?? "failed", ...durationMs },
      };
    default:
      return undefined;
  }
}

const OUTPUT_LIMIT = 4_000;

function renderOutput(response: unknown): string | undefined {
  if (response === undefined || response === null) return undefined;
  if (typeof response === "string") return response;
  return JSON.stringify(response, null, 2);
}

function clip(text: string | undefined): string | undefined {
  if (text === undefined || text === "") return undefined;
  return text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT - 1)}…` : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
