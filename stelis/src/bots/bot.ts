// `defineBot`: session state, a prompt, the shell commands that run its sessions,
// its tools, and the connections it listens on. Stelis hosts the session and
// knows nothing about what runs inside it.

import { z } from "zod";
import type { ConnectorTriggerDef } from "../connectors/connector.js";
import { isCommandDef, type CommandDef } from "../event-store/command.js";
import type { WorkflowDef } from "../tasks/workflow.js";
import { inspectInputSchema } from "../tasks/schema-inspection.js";
import type { ChatChannel } from "../stelisEvents.js";

export type { ChatChannel };

export interface ChatMessage {
  messageId: string;
  chatId: string;
  from: "user" | "bot";
  content: string;
  // Present for a Discord sender.
  author?: { id: string; name?: string };
  at: string;
}

// Available while resolving state, before a prompt exists.
export interface BotSessionContext {
  chatId: string;
  // The run, unique per session.
  taskId: string;
  botName: string;
  // This host's HTTP endpoint, available before the session process starts.
  stelisUrl: string;
  // The newest of `messages`.
  message: ChatMessage;
  // The user messages this session answers, oldest first: every one received
  // since the previous session took its last.
  messages: readonly ChatMessage[];
  // Task ids of this chat's earlier sessions that succeeded, oldest first, so
  // `sessions[0]` is a conversation that exists to resume; empty for the first.
  sessions: readonly string[];
  // The chat so far, oldest first.
  history(): Promise<ChatMessage[]>;
  // Earlier messages within this many milliseconds of session start, oldest first.
  // Excludes this session's
  // pending messages and anything queued for a later session.
  getMessages(options: { withinMs: number }): Promise<ChatMessage[]>;
}

export interface BotSession extends BotSessionContext {
  // The generated prompt followed by the chat protocol and tool list.
  prompt: string;
}

type MaybePromise<T> = T | PromiseLike<T>;

// Top-level state fields may be values, promises, or zero-argument loaders.
export type ResolvedBotState<State> = {
  [Key in keyof State]: Awaited<State[Key] extends () => infer Value ? Value : State[Key]>;
};

export type BotCli<State = Record<string, unknown>> =
  string | ((session: BotSession, state: State) => string);

export type BotTool = CommandDef | WorkflowDef;

export interface BotSpec<State extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  state?: (session: BotSessionContext) => MaybePromise<State>;
  prompt?: string | ((state: ResolvedBotState<State>) => string);
  // Relative to the project root, or absolute.
  cwd?: string;
  // Runs the first session, and every session without reopenSessionCli.
  newSessionCli: BotCli<ResolvedBotState<State>>;
  // Runs later sessions when an earlier session succeeded.
  reopenSessionCli?: BotCli<ResolvedBotState<State>>;
  mcpTools?: readonly BotTool[];
  connections?: readonly ConnectorTriggerDef[];
}

// Configs hold bots with different state shapes. defineBot infers and checks
// each shape before it enters that heterogeneous collection.
export interface BotDef<State extends Record<string, unknown> = any> extends Readonly<
  BotSpec<State>
> {
  readonly mcpTools: readonly BotTool[];
  readonly connections: readonly ConnectorTriggerDef[];
}

export function defineBot<State extends Record<string, unknown> = Record<string, never>>(
  spec: BotSpec<State>,
): BotDef<State> {
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty name.");
  }
  for (const key of ["newSessionCli", "reopenSessionCli", "prompt"] as const) {
    if (key !== "newSessionCli" && spec[key] === undefined) continue;
    if (typeof spec[key] !== "string" && typeof spec[key] !== "function") {
      throw new TypeError(`Bot "${spec.name}" needs a \`${key}\`: a string or a function.`);
    }
  }
  if (spec.state !== undefined && typeof spec.state !== "function") {
    throw new TypeError(`Bot "${spec.name}" state must be a function.`);
  }
  return {
    name: spec.name,
    state: spec.state,
    prompt: spec.prompt,
    cwd: spec.cwd,
    newSessionCli: spec.newSessionCli,
    reopenSessionCli: spec.reopenSessionCli,
    mcpTools: spec.mcpTools ?? [],
    connections: spec.connections ?? [],
  };
}

export async function resolveBotState<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  session: BotSessionContext,
): Promise<ResolvedBotState<State>> {
  const state = (await bot.state?.(session)) ?? {};
  const entries = await Promise.all(
    Object.entries(state).map(async ([key, value]) => [
      key,
      await (typeof value === "function" ? value() : value),
    ]),
  );
  return Object.fromEntries(entries) as ResolvedBotState<State>;
}

// Uses a fixed session-start time so slow state loaders do not move the window.
export function recentBotMessages(
  history: readonly ChatMessage[],
  messages: readonly ChatMessage[],
  withinMs: number,
  now: number,
): ChatMessage[] {
  if (!Number.isFinite(withinMs) || withinMs < 0) {
    throw new TypeError("Chat history withinMs must be a finite, non-negative number.");
  }
  const first = history.findIndex((message) => message.messageId === messages[0]?.messageId);
  return (first < 0 ? history : history.slice(0, first)).filter((message) => {
    const at = Date.parse(message.at);
    return at >= now - withinMs && at <= now;
  });
}

// The claim origin of a bot session, and the origin of everything the chat
// appends on the bot's behalf.
export const BOT_ORIGIN_PREFIX = "bot:";

export function botOrigin(name: string): string {
  return `${BOT_ORIGIN_PREFIX}${name}`;
}

export function isBotDef(value: unknown): value is BotDef {
  const def = value as BotDef | undefined;
  return (
    typeof def?.name === "string" &&
    (typeof def.newSessionCli === "string" || typeof def.newSessionCli === "function") &&
    Array.isArray(def.mcpTools) &&
    Array.isArray(def.connections)
  );
}

// A workflow qualifies as a tool when a command starts it: the bot sends that
// command and waits on the instance.
export function isToolWorkflow(def: WorkflowDef): boolean {
  return def.trigger.kind === "command";
}

/**
 * What a session is told: the generated prompt first, then how to speak into the chat
 * and read it, then each tool as its command or workflow name and
 * its command's input schema. The MCP tools take the session's run as
 * `taskId`, which nothing but this text can tell the model.
 */
export function renderBotPrompt<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  chatId: string,
  taskId: string,
  state: ResolvedBotState<State>,
): string {
  const parts: string[] = [];
  const prompt = typeof bot.prompt === "function" ? bot.prompt(state) : bot.prompt;
  if (prompt !== undefined && prompt.trim() !== "") parts.push(prompt.trim());

  parts.push(
    [
      `You are the bot "${bot.name}" in Stelis chat ${chatId}. This session is run ${taskId}.`,
      `Use the stelis MCP tools. Pass taskId "${taskId}" and chatId "${chatId}" to \`stelis_say\`.`,
      "Reply with one whole message per `stelis_say` call, using `content` for the text.",
      `Read chat context with \`stelis_chat_history\`, passing chatId "${chatId}", limit 10 and order "desc".`,
      "Use `before` with a messageId to read older messages. Page backward by passing `nextCursor` as `before`; stop when it is absent or you have enough context.",
    ].join("\n"),
  );

  if (bot.mcpTools.length > 0) {
    const lines = [
      `Call tools with \`stelis_run_tool\`, passing taskId "${taskId}", chatId "${chatId}", ` +
        "the listed name as `tool`, and its command payload as `input`.",
    ];
    if (bot.mcpTools.some(isCommandDef)) {
      lines.push(
        "Command tools return commandId, status, caused events, and an optional result directly. " +
          "Only status `done` confirms completion. For `rejected` or `failed`, report the reason. " +
          "A `pending` command is still unsettled; check saved state before retrying a change. " +
          "Command IDs cannot be passed to `stelis_wait`.",
      );
    }
    if (bot.mcpTools.some((tool) => !isCommandDef(tool))) {
      lines.push(
        "Workflow tools return a workflowId. Call `stelis_wait` with that workflowId as `taskId` " +
          "to read the outcome, including the handler's result under data.result. " +
          "If the result is pending, call `stelis_wait` again with the same ID.",
      );
    }
    lines.push("Available tools:");
    for (const tool of bot.mcpTools) {
      const command = isCommandDef(tool) ? tool : tool.trigger;
      const { schema } = inspectInputSchema(command.schema);
      lines.push(
        `- ${tool.name}: ${isCommandDef(tool) ? "command" : `sends command "${command.name}"`}; input schema ${JSON.stringify(schema)}`,
      );
    }
    parts.push(lines.join("\n"));
  }

  return parts.join("\n\n");
}

// Validates a tool's input against its command schema, for the API that sends
// the command on a session's behalf.
export function parseToolInput(
  tool: BotTool,
  input: unknown,
): { success: true; data: unknown } | { success: false; issues: z.core.$ZodIssue[] } {
  const parsed = (isCommandDef(tool) ? tool : tool.trigger).schema.safeParse(input);
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues };
}
