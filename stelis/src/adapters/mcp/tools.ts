import {
  McpServer,
  type CallToolResult,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import {
  CommandNotRunning,
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnknownProcessManager,
} from "../../core/runs/errors/run-errors.js";
import {
  NotAChatSession,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownTool,
} from "../../core/bots/errors/bot-errors.js";
import {
  QueryRefused,
  QueryRejected,
} from "../../core/eventsourcing/errors/event-errors.js";
import { toolDef, toolName } from "../../core/bots/definitions/bot.js";
import type { ChatService } from "../../core/bots/services/chat-service.js";
import type { EventLog } from "../../core/eventsourcing/services/event-log.js";
import {
  sendTool,
  type CommandRouter,
} from "../../core/eventsourcing/services/send-command.js";
import { isQueryDef } from "../../core/eventsourcing/definitions/command.js";
import type { Queries } from "../../core/eventsourcing/services/queries.js";
import type {
  McpTool,
  StelisMcpConfig,
} from "../../core/config/services/mcp-tools.js";
import { inspectInputSchema } from "../../core/runs/services/schema-inspection.js";
import { UnknownChatMessage } from "../../core/bots/errors/bot-errors.js";
import type { RunService } from "../../core/runs/services/run-service.js";
import {
  chatHistoryInput,
  chatHistoryOutput,
  completionInput,
  completionOutput,
  getRunInput,
  getRunOutput,
  runToolInput,
  runToolOutput,
  sayInput,
  sayOutput,
  sessionIds,
} from "./schemas.js";
import { reason } from "../../shared/reason.js";

export const STELIS_MCP_PROTOCOL_VERSION = "2026-07-28";
export const STELIS_MCP_TOOL_NAMES = [
  "stelis_get_run",
  "stelis_success",
  "stelis_fail",
  "stelis_say",
  "stelis_chat_history",
  "stelis_run_tool",
] as const;

const DEFAULT_WAIT_TIMEOUT_MS = 25_000;

export interface StelisMcpToolsOptions {
  runService: RunService;
  version: string;
  mcp?: StelisMcpConfig;
  session?: { chatId?: string; runId?: string };
  log?: EventLog;
  router?: CommandRouter;
  queries?: Queries;
  chats?: ChatService;
  warn?: (message: string) => void;
}

export function createStelisMcpServer(
  options: StelisMcpToolsOptions,
): McpServer {
  const warn = options.warn ?? (() => {});
  const ids = sessionIds(options.session);
  const server = new McpServer(
    { name: "stelis", version: options.version },
    {
      supportedProtocolVersions: [STELIS_MCP_PROTOCOL_VERSION],
      instructions:
        "For built-in tools that take runId, use the Run ID supplied by the host or a preceding tool call. Hosted chat tools obtain chatId and runId from the connection; omit these arguments. Project tools take only their command input. In a bot session, speak into the chat with stelis_say, read it with stelis_chat_history, and call project tools directly by their registered names. Query tools return their answer and save nothing; command tools return their outcome, or pending when the command is still running after two seconds.",
    },
  );

  server.registerTool(
    "stelis_get_run",
    {
      description:
        "Inspect one Stelis Run before acting. Returns its tags, current state, and the schemas its success and failure data must match.",
      inputSchema: getRunInput,
      outputSchema: getRunOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId }) =>
      runTool(warn, () => result(options.runService.inspect(runId))),
  );

  server.registerTool(
    "stelis_success",
    {
      description:
        "Record a successful Outcome for a Stelis Run after the work is complete. Inspect the Run first and supply a data object that matches its success schema. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, data }) =>
      runTool(warn, async () =>
        result(await options.runService.complete(runId, "success", data)),
      ),
  );

  server.registerTool(
    "stelis_fail",
    {
      description:
        "Record a failed Stelis Outcome when the Run cannot be completed. A successful tool call means the failed Outcome was stored. Inspect the Run first. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, data }) =>
      runTool(warn, async () =>
        result(await options.runService.complete(runId, "fail", data)),
      ),
  );

  server.registerTool(
    "stelis_say",
    {
      description:
        "Speak into a Stelis chat as the bot session identified by runId: one whole message per call. Returns accepted once the message command is saved; the message reaches the chat shortly after. With wait, block up to 25 seconds for the next message from the user and return it; omit content to only wait. A pending status means no message arrived; call again with wait and no content.",
      inputSchema: sayInput(ids),
      outputSchema: sayOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ chatId, runId, content, wait, timeoutMs }, context) =>
      runTool(warn, async () => {
        const chats = requireChats(options.chats);
        if (content === undefined && wait !== true) {
          throw new ToolFailure(
            "invalid_arguments",
            "Give content to say, wait to listen, or both.",
          );
        }
        if (content !== undefined) {
          await chats.say(chatId, runId, content);
        }
        if (wait !== true) {
          return result({ status: "accepted" as const });
        }
        const waited = await chats.wait(chatId, {
          runId,
          signal: context.mcpReq.signal,
          timeoutMs: timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS,
        });
        return result(
          "message" in waited
            ? {
                status: "received" as const,
                message: chats.forBot(waited.message),
              }
            : { status: "pending" as const },
        );
      }),
  );

  server.registerTool(
    "stelis_chat_history",
    {
      description:
        "Read a bounded page of user and bot messages in log order. Hosted bot sessions supply chatId through the connection; omit it. Without thread, read the top-level messages; with thread, a message id, read that message and its replies. Defaults to limit 10 and order desc (newest first); limit must be 1-100. For context older than the recent messages in your prompt, pass their earliest messageId as before. If no recent messages are included, call with no arguments to start at the latest messages. Use before to get messages older than a messageId, after for newer messages, or both for an interval. Cursors are exclusive and must belong to this chat. For another page, pass nextCursor as before for desc or after for asc, keeping the other boundary. No nextCursor means the interval is exhausted.",
      inputSchema: chatHistoryInput(ids),
      outputSchema: chatHistoryOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ chatId, ...historyOptions }) =>
      runTool(warn, () => {
        const chats = requireChats(options.chats);
        const page = chats.history(chatId, historyOptions);
        return result({
          ...page,
          messages: page.messages.map((message) => chats.forBot(message)),
        });
      }),
  );

  server.registerTool(
    "stelis_run_tool",
    {
      description:
        "Call one of the bot's tools from the session identified by runId, validating input against its schema. Query tools return their answer as result and save nothing. Command tools return commandId, status (done, rejected, failed or pending), caused events, and an optional result or reason directly. Only done confirms completion. A pending command is still running; check saved state before retrying a change. Invalid input comes back as an error with the issues to correct.",
      inputSchema: runToolInput(ids),
      outputSchema: runToolOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ chatId, runId, tool, input }, context) =>
      runTool(warn, async () =>
        result(
          await requireChats(options.chats).runTool(
            chatId,
            runId,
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
    if (
      allowed !== undefined &&
      !allowed.some((listed) => toolDef(listed) === toolDef(tool))
    ) {
      continue;
    }
    server.registerTool(
      toolName(tool),
      {
        description: tool.schema.description ?? defaultDescription(tool),
        inputSchema: mcpToolInput(tool),
        outputSchema: runToolOutput,
        annotations: isQueryDef(tool)
          ? { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
          : {
              destructiveHint: true,
              idempotentHint: false,
              openWorldHint: false,
            },
      },
      (input, context) =>
        runTool(warn, async () => {
          const { chatId, runId } = options.session ?? {};
          if (chatId !== undefined) {
            if (runId === undefined) {
              throw new ToolFailure(
                "not_a_session",
                "A bot MCP connection needs both X-Stelis-Chat-Id and X-Stelis-Run-Id.",
              );
            }
            return result(
              await requireChats(options.chats).runTool(
                chatId,
                runId,
                toolName(tool),
                input,
                context.mcpReq.signal,
              ),
            );
          }
          if (
            options.log === undefined ||
            (options.router === undefined && !isQueryDef(tool))
          ) {
            throw new ToolFailure(
              "no_command_router",
              "This server has no command router for MCP tools.",
            );
          }
          return result(
            await sendTool(
              {
                log: options.log,
                router: options.router,
                queries: options.queries,
              },
              tool,
              input,
              { origin: "mcp", runId },
              context.mcpReq.signal,
            ),
          );
        }),
    );
  }

  return server;
}

function defaultDescription(tool: McpTool): string {
  if (isQueryDef(tool)) {
    return `Read ${tool.name}. Returns its answer as result; nothing is saved.`;
  }
  return `Send ${tool.name}. Returns commandId, status, caused events and an optional result or reason. Only done confirms completion; a pending command is still running, so check saved state before retrying it.`;
}

function requireChats(chats: ChatService | undefined): ChatService {
  if (chats === undefined) {
    throw new ToolFailure("no_bots", "This server hosts no bots.");
  }
  return chats;
}

class ToolFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolFailure";
    this.code = code;
  }
}

function result<T extends object>(structuredContent: T): CallToolResult {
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

function toolFailure(error: unknown): {
  code: string;
  message: string;
  details?: unknown;
} {
  if (error instanceof UnknownRun) {
    return { code: "unknown_run", message: error.message };
  }
  if (error instanceof ToolFailure) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof UnknownBot) {
    return { code: "unknown_bot", message: error.message };
  }
  if (error instanceof UnknownChat) {
    return { code: "unknown_chat", message: error.message };
  }
  if (error instanceof UnknownChatMessage) {
    return { code: "unknown_chat_message", message: error.message };
  }
  if (error instanceof UnknownProcessManager) {
    return { code: "unknown_process_manager", message: error.message };
  }
  if (error instanceof UnknownTool) {
    return { code: "unknown_tool", message: error.message };
  }
  if (error instanceof NotAChatSession) {
    return { code: "not_a_session", message: error.message };
  }
  if (error instanceof QueryRefused) {
    return { code: error.code, message: error.message, details: error.details };
  }
  if (error instanceof QueryRejected) {
    return { code: "query_rejected", message: error.message };
  }
  if (error instanceof ToolInputError) {
    return {
      code: "invalid_tool_input",
      message: error.message,
      details: error.issues,
    };
  }
  if (error instanceof RunAlreadyTerminal) {
    return { code: "run_already_terminal", message: error.message };
  }
  if (error instanceof CommandNotRunning) {
    return { code: "command_not_running", message: error.message };
  }
  if (error instanceof CompletionValidationError) {
    return {
      code: "invalid_completion_data",
      message: error.message,
      details: error.issues,
    };
  }
  if (isAbortError(error)) {
    return { code: "cancelled", message: "The tool call was cancelled." };
  }
  return { code: "internal", message: "The tool call failed." };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

export function mcpToolInput(tool: McpTool): StandardSchemaWithJSON {
  const { schema } = inspectInputSchema(tool.schema);
  const deferToCommandValidation = (value: unknown) => ({ value });
  return {
    "~standard": {
      version: 1,
      vendor: "stelis",
      validate: deferToCommandValidation,
      jsonSchema: { input: () => schema, output: () => schema },
    },
  };
}
