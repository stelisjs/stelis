import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import type { z } from "zod";
import {
  CompletionValidationError,
  NotAChatSession,
  PromptRenderError,
  TaskAlreadyTerminal,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownTask,
  UnknownTool,
  UnknownWorkflow,
} from "../tasks/errors.js";
import { toolCommand } from "../bots/bot.js";
import type { ChatService, BotToolResult } from "../bots/chat-service.js";
import { isCommandDef } from "../event-store/command.js";
import { mcpToolInput, type McpTool, type StelisMcpConfig } from "./project-tools.js";
import { UnknownChatMessage } from "../bots/chat-history.js";
import { reportCompletion } from "../tasks/completion-report.js";
import type { TaskService } from "../tasks/task-service.js";
import {
  chatHistoryInput,
  chatHistoryOutput,
  completionInput,
  completionOutput,
  getTaskInput,
  getTaskOutput,
  runToolInput,
  runToolOutput,
  sayInput,
  sayOutput,
} from "./schemas.js";
import { reason } from "../client/http.js";

export const STELIS_MCP_PROTOCOL_VERSION = "2026-07-28";
export const STELIS_MCP_TOOL_NAMES = [
  "stelis_get_task",
  "stelis_success",
  "stelis_fail",
  "stelis_say",
  "stelis_chat_history",
  "stelis_run_tool",
] as const;

const DEFAULT_WAIT_TIMEOUT_MS = 25_000;

export interface StelisMcpToolsOptions {
  taskService: TaskService;
  version: string;
  mcp?: StelisMcpConfig;
  session?: { chatId?: string; taskId?: string };
  runProjectTool?: (
    tool: McpTool,
    input: unknown,
    signal: AbortSignal,
    taskId?: string,
  ) => Promise<BotToolResult>;
  isWorkflowLive?: (workflowId: string) => boolean;
  chats?: ChatService;
  deferDone?: (finish: () => void) => void;
  warn?: (message: string) => void;
}

export function createStelisMcpServer(options: StelisMcpToolsOptions): McpServer {
  const isWorkflowLive = options.isWorkflowLive ?? (() => false);
  const warn = options.warn ?? (() => {});
  const sessionIds = {
    chatId: bindSessionId(sayInput.shape.chatId, options.session?.chatId),
    taskId: bindSessionId(sayInput.shape.taskId, options.session?.taskId),
  };
  const server = new McpServer(
    { name: "stelis", version: options.version },
    {
      supportedProtocolVersions: [STELIS_MCP_PROTOCOL_VERSION],
      instructions:
        "For built-in tools that take taskId, use the Run ID supplied by the host or a preceding tool call. Hosted chat tools obtain chatId and taskId from the connection; omit these arguments. Project tools take only their command input. In a bot session, speak into the chat with stelis_say, read it with stelis_chat_history, and call project tools directly by their registered names. Command tools return their outcome directly; workflow tools return a workflow ID. Use project status tools or the dashboard to inspect workflow outcomes.",
    },
  );

  server.registerTool(
    "stelis_get_task",
    {
      description:
        "Inspect one Stelis Run before acting. Returns its prompt, input, current state, and completion contracts.",
      inputSchema: getTaskInput,
      outputSchema: getTaskOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ taskId }) =>
      runTool(warn, () => {
        const inspected = options.taskService.inspect(taskId);
        return result({ ...inspected, prompt: inspected.prompt ?? null });
      }),
  );

  server.registerTool(
    "stelis_success",
    {
      description:
        "Record a successful Outcome for a Stelis Run after the work is complete. Inspect the Run first and supply a data object that satisfies its success contract. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ taskId, data }) =>
      runTool(warn, async () => {
        const completed = await options.taskService.succeed(taskId, data);
        return result(reportCompletion(taskId, "succeeded", completed, isWorkflowLive));
      }),
  );

  server.registerTool(
    "stelis_fail",
    {
      description:
        "Record a failed Stelis Outcome when the Run cannot be completed. A successful tool call means the failed Outcome was stored. Inspect the Run first. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ taskId, data }) =>
      runTool(warn, async () => {
        const completed = await options.taskService.fail(taskId, data);
        return result(reportCompletion(taskId, "failed", completed, isWorkflowLive));
      }),
  );

  server.registerTool(
    "stelis_say",
    {
      description:
        "Speak into a Stelis chat as the bot session identified by taskId: one whole message per call. With done, end this session once the message is sent; the chat continues in a later session. With wait, block up to 25 seconds for the next message from the user and return it; omit content to only wait or only finish. A pending status means no message arrived; call again with wait and no content, or finish with done.",
      inputSchema: sayInput.extend(sessionIds),
      outputSchema: sayOutput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ chatId, taskId, content, wait, done, timeoutMs }, context) =>
      runTool(warn, async () => {
        const chats = requireChats(options.chats);
        if (content === undefined && wait !== true && done !== true) {
          throw new ToolFailure(
            "invalid_arguments",
            "Give content to say, wait to listen, done to finish, or a combination.",
          );
        }
        if (wait === true && done === true) {
          throw new ToolFailure(
            "invalid_arguments",
            "A session cannot both wait for a message and finish.",
          );
        }
        if (done === true) {
          const said = await chats.say(chatId, taskId, content, {
            done: true,
            deferDone: options.deferDone,
          });
          return result({ messageId: said.messageId, status: "done" as const });
        }
        const said = content === undefined ? undefined : await chats.say(chatId, taskId, content);
        if (wait !== true) return result({ messageId: said?.messageId, status: "sent" as const });
        const waited = await chats.wait(chatId, {
          taskId,
          signal: context.mcpReq.signal,
          timeoutMs: timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS,
        });
        return result(
          "message" in waited
            ? {
                messageId: said?.messageId,
                status: "received" as const,
                message: chats.attachments.forBot(waited.message),
              }
            : { messageId: said?.messageId, status: "pending" as const },
        );
      }),
  );

  server.registerTool(
    "stelis_chat_history",
    {
      description:
        "Read a bounded page of user and bot messages in log order. Hosted bot sessions supply chatId through the connection; omit it. Defaults to limit 10 and order desc (newest first); limit must be 1-100. For context older than the recent messages in your prompt, pass their earliest messageId as before. If no recent messages are included, call with no arguments to start at the latest messages. Use before to get messages older than a messageId, after for newer messages, or both for an interval. Cursors are exclusive and must belong to this chat. For another page, pass nextCursor as before for desc or after for asc, keeping the other boundary. No nextCursor means the interval is exhausted.",
      inputSchema: chatHistoryInput.extend({ chatId: sessionIds.chatId }),
      outputSchema: chatHistoryOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ chatId, ...historyOptions }) =>
      runTool(warn, () => {
        const chats = requireChats(options.chats);
        const page = chats.history(chatId, historyOptions);
        return result({
          ...page,
          messages: page.messages.map((message) => chats.attachments.forBot(message)),
        });
      }),
  );

  server.registerTool(
    "stelis_run_tool",
    {
      description:
        "Call one of the bot's tools from the session identified by taskId, validating input against its command schema. Command tools return commandId, status (done, rejected, failed or pending), caused events, and an optional result or reason directly. Only done confirms completion. A pending command is unsettled; check saved state before retrying a change. Workflow tools return a workflowId; inspect the outcome through project status tools or the dashboard. Invalid input comes back as an error with the issues to correct.",
      inputSchema: runToolInput.extend(sessionIds),
      outputSchema: runToolOutput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ chatId, taskId, tool, input }, context) =>
      runTool(warn, async () =>
        result(
          await requireChats(options.chats).runTool(
            chatId,
            taskId,
            tool,
            input,
            context.mcpReq.signal,
          ),
        ),
      ),
  );

  const allowed =
    options.session?.chatId === undefined
      ? undefined
      : requireChats(options.chats).toolsForChat(options.session.chatId);
  for (const tool of options.mcp?.tools ?? []) {
    if (allowed !== undefined && !allowed.includes(tool)) continue;
    const command = toolCommand(tool);
    server.registerTool(
      tool.name,
      {
        description:
          command.schema.description ??
          (isCommandDef(tool)
            ? `Send ${tool.name}. Returns commandId, status, caused events and an optional result or reason. Only done confirms completion; check saved state before retrying a pending change.`
            : `Start ${tool.name}. Returns a workflowId. Inspect the outcome through project status tools or the dashboard.`),
        inputSchema: mcpToolInput(tool),
        outputSchema: runToolOutput,
        annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
      },
      (input, context) =>
        runTool(warn, async () => {
          const { chatId, taskId } = options.session ?? {};
          if (chatId !== undefined) {
            if (taskId === undefined)
              throw new ToolFailure(
                "not_a_session",
                "A bot MCP connection needs both X-Stelis-Chat-Id and X-Stelis-Task-Id.",
              );
            return result(
              await requireChats(options.chats).runTool(
                chatId,
                taskId,
                tool.name,
                input,
                context.mcpReq.signal,
              ),
            );
          }
          if (options.runProjectTool === undefined)
            throw new ToolFailure(
              "no_command_router",
              "This server has no command router for MCP tools.",
            );
          return result(await options.runProjectTool(tool, input, context.mcpReq.signal, taskId));
        }),
    );
  }

  return server;
}

// A reopened client may still supply IDs from its previous turn. The host's
// current request identifies the session; unbound clients must supply their IDs.
function bindSessionId(schema: z.ZodString, id: string | undefined) {
  return id === undefined ? schema : schema.optional().transform(() => id);
}

function requireChats(chats: ChatService | undefined): ChatService {
  if (chats === undefined) throw new ToolFailure("no_bots", "This server hosts no bots.");
  return chats;
}

// A failure with a code of its own, for what no service error names.
class ToolFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolFailure";
    this.code = code;
  }
}

function result<T extends object>(structuredContent: T): CallToolResult {
  // Validate the same JSON in both forms, including envelope timestamps and
  // omitted optional fields in command outcomes.
  const text = JSON.stringify(structuredContent, null, 2);
  return {
    content: [{ type: "text", text }],
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  };
}

async function runTool(
  warn: (message: string) => void,
  operation: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await operation();
  } catch (error) {
    const failure = toolFailure(error);
    if (failure.code === "internal") {
      warn(`MCP tool failed: ${reason(error)}`);
    }
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
    };
  }
}

function toolFailure(error: unknown): { code: string; message: string; details?: unknown } {
  if (error instanceof UnknownTask) {
    return { code: "unknown_task", message: error.message };
  }
  if (error instanceof ToolFailure) return { code: error.code, message: error.message };
  if (error instanceof UnknownBot) return { code: "unknown_bot", message: error.message };
  if (error instanceof UnknownChat) return { code: "unknown_chat", message: error.message };
  if (error instanceof UnknownChatMessage) {
    return { code: "unknown_chat_message", message: error.message };
  }
  if (error instanceof UnknownWorkflow) return { code: "unknown_workflow", message: error.message };
  if (error instanceof UnknownTool) return { code: "unknown_tool", message: error.message };
  if (error instanceof NotAChatSession) return { code: "not_a_session", message: error.message };
  if (error instanceof ToolInputError) {
    return { code: "invalid_tool_input", message: error.message, details: error.issues };
  }
  if (error instanceof TaskAlreadyTerminal) {
    return { code: "task_already_terminal", message: error.message };
  }
  if (error instanceof CompletionValidationError) {
    return {
      code: "invalid_completion_data",
      message: error.message,
      details: error.issues,
    };
  }
  if (error instanceof PromptRenderError) {
    return { code: "prompt_render_failed", message: error.message };
  }
  if (isAbortError(error)) {
    return { code: "cancelled", message: "The tool call was cancelled." };
  }
  return { code: "internal", message: "The tool call failed." };
}

function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}
