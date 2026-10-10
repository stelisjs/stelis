import { z } from "zod";
import type { Attachment, BotAttachment } from "./attachment.js";
import { isCommandDef, type CommandDef } from "../event-store/command.js";
import { workflowTriggers, type WorkflowDef } from "../runs/workflow.js";

export interface ChatMessage {
  messageId: string;
  chatId: string;
  from: "user" | "bot";
  content: string;
  notice?: "session-finished";
  // The session that sent a bot message.
  runId?: string;
  at: string;
  attachments?: Attachment[];
}

export type BotChatMessage = Omit<ChatMessage, "attachments"> & { attachments?: BotAttachment[] };

// Available while resolving state, before a prompt exists.
export interface BotSessionContext {
  chatId: string;
  // The run, unique per session.
  runId: string;
  botName: string;
  // This host's HTTP endpoint, available before the session process starts.
  stelisUrl: string;
  // The newest user message assigned to this session.
  message: BotChatMessage;
  // Successful run ids in the conversation being reopened, oldest first.
  // `sessions[0]` is its resume target; empty when starting a new conversation.
  sessions: readonly string[];
  // The chat so far, oldest first.
  history(): Promise<BotChatMessage[]>;
  // All pending user messages assigned to this session, oldest first.
  // Call .toString() for compact JSON with messageId, from, content and attachments.
  getPendingMessages(): BotChatMessage[];
  // Earlier messages within `withinMs` of session start, followed by all pending
  // messages regardless of age. Excludes anything queued for later sessions.
  // Call .toString() for the same compact JSON as getPendingMessages().
  getMessages(options: { withinMs: number }): BotChatMessage[];
}

export interface BotSession extends BotSessionContext {
  // The generated prompt followed by chat instructions and session IDs.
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
  id: string;
  name: string;
  state?: (session: BotSessionContext) => MaybePromise<State>;
  newSessionPrompt?: string | ((state: ResolvedBotState<State>) => string);
  // Defaults to newSessionPrompt when omitted.
  reopenedSessionPrompt?: string | ((state: ResolvedBotState<State>) => string);
  // Relative to the project root, or absolute.
  cwd?: string;
  // Runs when there is no successful conversation to reopen within the window.
  newSession: BotCli<ResolvedBotState<State>>;
  reopenSession?: {
    // Reopen only when the incoming message is less than this many milliseconds
    // after the preceding chat message. Zero always starts a new conversation.
    withinMs: number;
    command: BotCli<ResolvedBotState<State>>;
  };
  // Resolved with the session's command, and run by a human reopening the finished
  // session's terminal. That process works nothing and reports nothing.
  reopenTerminal?: BotCli<ResolvedBotState<State>>;
  mcpTools?: readonly BotTool[];
}

// Configs hold bots with different state shapes. defineBot infers and checks
// each shape before it enters that heterogeneous collection.
export interface BotDef<State extends Record<string, unknown> = any> extends Readonly<
  BotSpec<State>
> {
  readonly mcpTools: readonly BotTool[];
}

export function defineBot<State extends Record<string, unknown> = Record<string, never>>(
  spec: BotSpec<State>,
): BotDef<State> {
  if (typeof spec.id !== "string" || spec.id.trim().length === 0)
    throw new TypeError("A bot needs a non-empty ID.");
  validateBotSpec(spec);
  return {
    id: spec.id,
    name: spec.name,
    state: spec.state,
    newSessionPrompt: spec.newSessionPrompt,
    reopenedSessionPrompt: spec.reopenedSessionPrompt,
    cwd: spec.cwd,
    newSession: spec.newSession,
    reopenSession: spec.reopenSession,
    reopenTerminal: spec.reopenTerminal,
    mcpTools: spec.mcpTools ?? [],
  };
}

export function validateBotSpec<State extends Record<string, unknown>>(
  spec: Omit<BotSpec<State>, "id">,
): void {
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty name.");
  }
  for (const key of [
    "newSession",
    "newSessionPrompt",
    "reopenedSessionPrompt",
    "reopenTerminal",
  ] as const) {
    if (key !== "newSession" && spec[key] === undefined) continue;
    if (typeof spec[key] !== "string" && typeof spec[key] !== "function") {
      throw new TypeError(`Bot "${spec.name}" needs a \`${key}\`: a string or a function.`);
    }
  }
  if (spec.reopenSession !== undefined) {
    const reopen = spec.reopenSession;
    if (
      reopen === null ||
      typeof reopen !== "object" ||
      !Number.isFinite(reopen.withinMs) ||
      reopen.withinMs < 0
    ) {
      throw new TypeError(
        `Bot "${spec.name}" reopenSession.withinMs must be a finite, non-negative number.`,
      );
    }
    if (typeof reopen.command !== "string" && typeof reopen.command !== "function") {
      throw new TypeError(
        `Bot "${spec.name}" needs a \`reopenSession.command\`: a string or a function.`,
      );
    }
  }
  if (spec.state !== undefined && typeof spec.state !== "function") {
    throw new TypeError(`Bot "${spec.name}" state must be a function.`);
  }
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

export function botMessages<T extends ChatMessage>(messages: readonly T[]): T[] {
  return Object.defineProperty([...messages], "toString", {
    value(this: ChatMessage[]) {
      return JSON.stringify(
        this.map(({ messageId, from, content, attachments }) => ({
          messageId,
          from,
          content,
          attachments,
        })),
      );
    },
  });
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
  const earlier = (first < 0 ? history : history.slice(0, first)).filter((message) => {
    const at = Date.parse(message.at);
    return at >= now - withinMs && at <= now;
  });
  return [...earlier, ...messages];
}

// The origin of a bot session's run, and of everything the chat
// appends on the bot's behalf.
export const BOT_ORIGIN_PREFIX = "bot:";

export function botOrigin(name: string): string {
  return `${BOT_ORIGIN_PREFIX}${name}`;
}

export function isBotDef(value: unknown): value is BotDef {
  const def = value as BotDef | undefined;
  return (
    typeof def?.id === "string" &&
    def.id.trim().length > 0 &&
    typeof def.name === "string" &&
    (typeof def.newSession === "string" || typeof def.newSession === "function") &&
    Array.isArray(def.mcpTools)
  );
}

// A workflow qualifies as a tool when a command starts it: the bot sends that
// command and waits on the instance.
export function isToolWorkflow(def: WorkflowDef): boolean {
  const triggers = workflowTriggers(def);
  return triggers.length === 1 && isCommandDef(triggers[0]);
}

// Tools need one unambiguous command and input schema.
export function toolCommand(tool: BotTool): CommandDef {
  if (isCommandDef(tool)) return tool;
  const triggers = workflowTriggers(tool);
  if (triggers.length !== 1 || !isCommandDef(triggers[0]))
    throw new TypeError(`Workflow tool "${tool.name}" needs exactly one command trigger.`);
  return triggers[0];
}

/** Appends chat instructions. MCP supplies session context, descriptions and schemas. */
export function renderBotPrompt<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  _chatId: string,
  _runId: string,
  state: ResolvedBotState<State>,
  reopen = false,
): string {
  const parts: string[] = [];
  const source = reopen
    ? (bot.reopenedSessionPrompt ?? bot.newSessionPrompt)
    : bot.newSessionPrompt;
  const prompt = typeof source === "function" ? source(state) : source;
  if (prompt !== undefined && prompt.trim() !== "") parts.push(prompt.trim());

  parts.push(
    [
      `You are the bot "${bot.name}" in Stelis.`,
      "Send all user-facing replies with `stelis_say`.",
      "Use `stelis_chat_history` when you need more context.",
      "Attachments include a local `path` to read with your own file tools and a `url` that serves the file; use the `url` wherever the file needs a link.",
    ].join("\n"),
  );

  return parts.join("\n\n");
}

// Validates a tool's input against its command schema, for the API that sends
// the command on a session's behalf.
export function parseToolInput(
  tool: BotTool,
  input: unknown,
): { success: true; data: unknown } | { success: false; issues: z.core.$ZodIssue[] } {
  const parsed = toolCommand(tool).schema.safeParse(input);
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues };
}
