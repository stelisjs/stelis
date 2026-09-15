// `defineBot`: a persona, the shell command that runs its session, the commands and workflows
// it may use, and the connections it listens on. Stelis hosts the session and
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

// The argument of a bot's `command` and `reopen` functions.
export interface BotSession {
  chatId: string;
  // The run, unique per session.
  taskId: string;
  botName: string;
  // This host's HTTP endpoint, available before the session process starts.
  stelisUrl: string;
  // Persona, chat protocol and tool list, rendered by Stelis.
  prompt: string;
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
}

export type BotCommand = string | ((session: BotSession) => string | Promise<string>);

export type BotTool = CommandDef | WorkflowDef;

export interface BotSpec {
  name: string;
  // The first paragraph of the rendered prompt.
  persona?: string;
  // Relative to the project root, or absolute.
  cwd?: string;
  // Runs a chat's first session, and every session of a bot without `reopen`.
  command: BotCommand;
  // Runs a chat's later sessions, so `claude --resume` continues the first one.
  reopen?: BotCommand;
  // Commands and workflows with a command trigger, called by their declared name.
  tools?: readonly BotTool[];
  // Connector subscriptions whose messages open and continue chats.
  connections?: readonly ConnectorTriggerDef[];
}

export interface BotDef {
  readonly name: string;
  readonly persona?: string;
  readonly cwd?: string;
  readonly command: BotCommand;
  readonly reopen?: BotCommand;
  readonly tools: readonly BotTool[];
  readonly connections: readonly ConnectorTriggerDef[];
}

export function defineBot(spec: BotSpec): BotDef {
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError("A bot needs a non-empty name.");
  }
  if (typeof spec.command !== "string" && typeof spec.command !== "function") {
    throw new TypeError(`Bot "${spec.name}" needs a \`command\`: a shell string or a function.`);
  }
  return {
    name: spec.name,
    persona: spec.persona,
    cwd: spec.cwd,
    command: spec.command,
    reopen: spec.reopen,
    tools: spec.tools ?? [],
    connections: spec.connections ?? [],
  };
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
    (typeof def.command === "string" || typeof def.command === "function") &&
    Array.isArray(def.tools) &&
    Array.isArray(def.connections)
  );
}

// A workflow qualifies as a tool when a command starts it: the bot sends that
// command and waits on the instance.
export function isToolWorkflow(def: WorkflowDef): boolean {
  return def.trigger.kind === "command";
}

/**
 * What a session is told: the persona first, then how to speak into the chat
 * and read it, then each tool as its command or workflow name and
 * its command's input schema. The MCP tools take the session's run as
 * `taskId`, which nothing but this text can tell the model.
 */
export function renderBotPrompt(bot: BotDef, chatId: string, taskId: string): string {
  const parts: string[] = [];
  if (bot.persona !== undefined && bot.persona.trim() !== "") parts.push(bot.persona.trim());

  parts.push(
    [
      `You are the bot "${bot.name}" in Stelis chat ${chatId}. This session is run ${taskId}.`,
      `Use the stelis MCP tools. Pass taskId "${taskId}" and chatId "${chatId}" to \`stelis_say\`.`,
      "Reply with one whole message per `stelis_say` call, using `content` for the text.",
      `Read chat context with \`stelis_chat_history\`, passing chatId "${chatId}", limit 10 and order "desc".`,
      "Use `before` with a messageId to read older messages. Page backward by passing `nextCursor` as `before`; stop when it is absent or you have enough context.",
    ].join("\n"),
  );

  if (bot.tools.length > 0) {
    const lines = [
      `Call tools with \`stelis_run_tool\`, passing taskId "${taskId}", chatId "${chatId}", ` +
        "the listed name as `tool`, and its command payload as `input`.",
    ];
    if (bot.tools.some(isCommandDef)) {
      lines.push(
        "Command tools return commandId, status, caused events, and an optional result directly. " +
          "Only status `done` confirms completion. For `rejected` or `failed`, report the reason. " +
          "A `pending` command is still unsettled; check saved state before retrying a change. " +
          "Command IDs cannot be passed to `stelis_wait`.",
      );
    }
    if (bot.tools.some((tool) => !isCommandDef(tool))) {
      lines.push(
        "Workflow tools return a workflowId. Call `stelis_wait` with that workflowId as `taskId` " +
          "to read the outcome, including the handler's result under data.result. " +
          "If the result is pending, call `stelis_wait` again with the same ID.",
      );
    }
    lines.push("Available tools:");
    for (const tool of bot.tools) {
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
