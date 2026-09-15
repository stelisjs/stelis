import { McpServer, type CallToolResult, type ServerContext } from "@modelcontextprotocol/server";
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
import type { ChatService, BotToolResult } from "../bots/chat-service.js";
import { isCommandDef } from "../event-store/command.js";
import { mcpToolInput, type McpTool, type StelisMcpConfig } from "./project-tools.js";
import { UnknownChatMessage } from "../bots/chat-history.js";
import type { WorkflowOutcome } from "../tasks/workflow-router.js";
import { reportCompletion } from "../tasks/completion-report.js";
import type { TaskService, WaitResult } from "../tasks/task-service.js";
import {
  askInput,
  askOutput,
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
  waitInput,
  waitOutput,
} from "./schemas.js";

export const STELIS_MCP_PROTOCOL_VERSION = "2026-07-28";
export const STELIS_MCP_TOOL_NAMES = [
  "stelis_get_task",
  "stelis_success",
  "stelis_fail",
  "stelis_ask",
  "stelis_wait",
  "stelis_say",
  "stelis_chat_history",
  "stelis_run_tool",
] as const;

const DEFAULT_WAIT_TIMEOUT_MS = 25_000;
const UNKNOWN_TASK_GRACE_MS = 10_000;
const FIRST_LOOKUP_RETRY_MS = 25;
const MAX_LOOKUP_RETRY_MS = 500;

// What `stelis_wait` needs to answer for a workflow id.
export interface McpWorkflowWaits {
  has(workflowId: string): boolean;
  awaitInstance(workflowId: string, signal: AbortSignal): Promise<WorkflowOutcome | undefined>;
}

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
  workflows?: McpWorkflowWaits;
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
        "For built-in tools that take taskId, use the Run or workflow ID supplied by the host or a preceding tool call. Hosted chat tools obtain chatId and taskId from the connection; omit these arguments. Project tools take only their command input. Keep the agent session active while an Ask is pending, or resume it later and call stelis_wait with the durable Ask ID. In a bot session, speak into the chat with stelis_say, read it with stelis_chat_history, and call project tools directly by their registered names. Command tools return their outcome directly; workflow tools return a workflow id for stelis_wait.",
    },
  );

  server.registerTool(
    "stelis_get_task",
    {
      description:
        "Inspect one Stelis Run before acting. Returns its prompt, input, current state, completion contracts, and durable Asks. Use askCursor from the result to read another Ask page.",
      inputSchema: getTaskInput,
      outputSchema: getTaskOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ taskId, askCursor, askLimit }) =>
      runTool(warn, () => {
        const inspected = options.taskService.inspect(taskId, { askCursor, askLimit });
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
    "stelis_ask",
    {
      description:
        "Create one durable human Ask for a non-terminal Run and return its Ask ID immediately. Save that ID. Keep the agent session active to wait for an answer, or resume later and call stelis_wait. Do not repeat this call after a lost response; inspect the parent Run for the existing Ask first.",
      inputSchema: askInput,
      outputSchema: askOutput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ taskId, questions }) =>
      runTool(warn, async () =>
        result({ askId: await options.taskService.askFor(taskId, questions) }),
      ),
  );

  server.registerTool(
    "stelis_wait",
    {
      description:
        "Wait up to 25 seconds for the named Run, Ask or workflow instance. Pass an Ask ID to collect human answers under data.answers, or the workflow id a project tool returned to learn how the tool ended, with the handler's result under data.result. A pending result means no Outcome arrived; call again while the agent session remains active, or resume the session later with the same durable ID. A failed Outcome is returned as data and is not a tool error.",
      inputSchema: waitInput,
      outputSchema: waitOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ taskId, timeoutMs }, context) =>
      runTool(warn, async () => {
        const budget = timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
        if (options.workflows?.has(taskId)) {
          const outcome = await waitForWorkflow(options.workflows, taskId, budget, context);
          return result(
            outcome === undefined
              ? { taskId, status: "pending" as const }
              : { taskId, status: outcome.status, data: workflowData(outcome) },
          );
        }
        const waited = await waitForKnownTask(options.taskService, taskId, budget, context);
        return result(
          waited.status === "timeout"
            ? { taskId, status: "pending" as const }
            : { taskId, status: waited.status, data: waited.data },
        );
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
          const said = await chats.say(chatId, taskId, content, { done: true });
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
            ? { messageId: said?.messageId, status: "received" as const, message: waited.message }
            : { messageId: said?.messageId, status: "pending" as const },
        );
      }),
  );

  server.registerTool(
    "stelis_chat_history",
    {
      description:
        "Read a bounded page of user and bot messages in log order. Defaults to limit 10 and order desc (newest first); limit must be 1-100. Use before to get messages older than a messageId, after for newer messages, or both for an interval. Cursors are exclusive and must belong to this chat. For another page, pass nextCursor as before for desc or after for asc, keeping the other boundary. No nextCursor means the interval is exhausted.",
      inputSchema: chatHistoryInput.extend({ chatId: sessionIds.chatId }),
      outputSchema: chatHistoryOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ chatId, ...historyOptions }) =>
      runTool(warn, () => result(requireChats(options.chats).history(chatId, historyOptions))),
  );

  server.registerTool(
    "stelis_run_tool",
    {
      description:
        "Call one of the bot's tools from the session identified by taskId, validating input against its command schema. Command tools return commandId, status (done, rejected, failed or pending), caused events, and an optional result or reason directly. Only done confirms completion. A pending command is unsettled; check saved state before retrying a change. Command IDs cannot be passed to stelis_wait. Workflow tools return a workflowId; call stelis_wait with that id for the outcome. Invalid input comes back as an error with the issues to correct.",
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
    const command = isCommandDef(tool) ? tool : tool.trigger;
    server.registerTool(
      tool.name,
      {
        description:
          command.schema.description ??
          (isCommandDef(tool)
            ? `Send ${tool.name}. Returns commandId, status, caused events and an optional result or reason. Only done confirms completion; check saved state before retrying a pending change.`
            : `Start ${tool.name}. Returns a workflowId; call stelis_wait with that ID as taskId to read its outcome.`),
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

function workflowData(outcome: WorkflowOutcome): Record<string, unknown> {
  return {
    workflowId: outcome.workflowId,
    name: outcome.name,
    ...(outcome.result === undefined ? {} : { result: outcome.result }),
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
  };
}

async function waitForWorkflow(
  workflows: McpWorkflowWaits,
  workflowId: string,
  timeoutMs: number,
  context: ServerContext,
): Promise<WorkflowOutcome | undefined> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  context.mcpReq.signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await workflows.awaitInstance(workflowId, controller.signal);
  } finally {
    clearTimeout(timer);
    context.mcpReq.signal.removeEventListener("abort", onAbort);
  }
}

async function waitForKnownTask(
  taskService: TaskService,
  taskId: string,
  timeoutMs: number,
  context: ServerContext,
): Promise<WaitResult> {
  const deadline = Date.now() + timeoutMs;
  const unknownUntil = Date.now() + Math.min(timeoutMs, UNKNOWN_TASK_GRACE_MS);
  let retryMs = FIRST_LOOKUP_RETRY_MS;

  for (;;) {
    const remaining = Math.max(0, deadline - Date.now());
    try {
      return await taskService.waitForOutcome(taskId, {
        signal: context.mcpReq.signal,
        timeoutMs: remaining,
      });
    } catch (error) {
      if (!(error instanceof UnknownTask) || Date.now() >= unknownUntil) throw error;
      const delayMs = Math.min(retryMs, Math.max(0, unknownUntil - Date.now()));
      await abortableDelay(delayMs, context.mcpReq.signal);
      retryMs = Math.min(retryMs * 2, MAX_LOOKUP_RETRY_MS);
    }
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal.removeEventListener("abort", aborted);
      resolve();
    }
    function aborted() {
      clearTimeout(timer);
      signal.removeEventListener("abort", aborted);
      reject(signal.reason);
    }
    signal.addEventListener("abort", aborted, { once: true });
  });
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
      warn(`MCP tool failed: ${error instanceof Error ? error.message : String(error)}`);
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
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error && error.name === "AbortError";
}
