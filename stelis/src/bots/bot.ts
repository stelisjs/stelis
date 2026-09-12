// `defineBot`: a persona, the shell command that runs its session, the workflows
// it may trigger, and the connections it listens on. Stelis hosts the session and
// knows nothing about what runs inside it.

import { z } from "zod";
import type { ConnectorTriggerDef } from "../connectors/connector.js";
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
  // Persona, chat protocol and tool list, rendered by Stelis.
  prompt: string;
  // The message that started this session.
  message: ChatMessage;
  // Task ids of this chat's earlier sessions, oldest first: empty for the first.
  sessions: readonly string[];
  // The chat so far, oldest first.
  history(): Promise<ChatMessage[]>;
}

export type BotCommand = string | ((session: BotSession) => string | Promise<string>);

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
  // Workflows with a command trigger; a session runs one by sending its command.
  tools?: readonly WorkflowDef[];
  // Connector subscriptions whose messages open and continue chats.
  connections?: readonly ConnectorTriggerDef[];
}

export interface BotDef {
  readonly name: string;
  readonly persona?: string;
  readonly cwd?: string;
  readonly command: BotCommand;
  readonly reopen?: BotCommand;
  readonly tools: readonly WorkflowDef[];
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
 * and read it, then each tool as its workflow name, the command it sends and
 * that command's input schema. The MCP tools take the session's run as
 * `taskId`, which nothing but this text can tell the model.
 */
export function renderBotPrompt(bot: BotDef, chatId: string, taskId: string): string {
  const parts: string[] = [];
  if (bot.persona !== undefined && bot.persona.trim() !== "") parts.push(bot.persona.trim());

  parts.push(
    [
      `You are the bot "${bot.name}" in Stelis chat ${chatId}. This session is run ${taskId}: ` +
        `pass it as \`taskId\` to the stelis MCP tools; the stelis CLI reads it from STELIS_TASK_ID.`,
      `Reply with one whole message per call: \`stelis say --chat ${chatId} "<text>"\`, or the ` +
        `\`stelis_say\` MCP tool. Adding \`--wait\` blocks until the next message from the ` +
        `user arrives and prints it, so you can keep this session open across turns; ` +
        `\`stelis say --chat ${chatId} --wait\` with no text only waits.`,
      `Read the chat so far with \`stelis chat history ${chatId}\` or the \`stelis_chat_history\` tool.`,
    ].join("\n"),
  );

  if (bot.tools.length > 0) {
    const lines = [
      "Tools are workflows you start by sending their command: " +
        "`stelis run <workflow> --input '<json>'` (or the `stelis_run_tool` MCP tool) prints a " +
        "workflow id, and `stelis wait <workflow-id>` (or `stelis_wait`) reports how it ended, " +
        "with the handler's result when it returned one. Available tools:",
    ];
    for (const tool of bot.tools) {
      const { schema } = inspectInputSchema(tool.trigger.schema);
      lines.push(
        `- ${tool.name}: sends command "${tool.trigger.name}"; input schema ${JSON.stringify(schema)}`,
      );
    }
    parts.push(lines.join("\n"));
  }

  return parts.join("\n\n");
}

// Validates a tool's input against its command schema, for the API that sends
// the command on a session's behalf.
export function parseToolInput(
  tool: WorkflowDef,
  input: unknown,
): { success: true; data: unknown } | { success: false; issues: z.core.$ZodIssue[] } {
  const parsed = tool.trigger.schema.safeParse(input);
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues };
}
