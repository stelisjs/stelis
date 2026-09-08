import {
  McpServer,
  type CallToolResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { CompletionValidationError, PromptRenderError, TaskAlreadyTerminal, UnknownTask } from "../tasks/errors.js";
import { reportCompletion } from "../tasks/completion-report.js";
import type { TaskService, WaitResult } from "../tasks/task-service.js";
import {
  askInput,
  askOutput,
  completionInput,
  completionOutput,
  getTaskInput,
  getTaskOutput,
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
] as const;

const DEFAULT_WAIT_TIMEOUT_MS = 25_000;
const UNKNOWN_TASK_GRACE_MS = 10_000;
const FIRST_LOOKUP_RETRY_MS = 25;
const MAX_LOOKUP_RETRY_MS = 500;

export interface StelisMcpToolsOptions {
  taskService: TaskService;
  version: string;
  isWorkflowLive?: (workflowId: string) => boolean;
  warn?: (message: string) => void;
}

export function createStelisMcpServer(options: StelisMcpToolsOptions): McpServer {
  const isWorkflowLive = options.isWorkflowLive ?? (() => false);
  const warn = options.warn ?? (() => {});
  const server = new McpServer(
    { name: "stelis", version: options.version },
    {
      supportedProtocolVersions: [STELIS_MCP_PROTOCOL_VERSION],
      instructions:
        "Use the Stelis tools only with the Run ID supplied by the host. Keep the agent session active while an Ask is pending, or resume it later and call stelis_wait with the durable Ask ID.",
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
      runTool(warn, async () => result({ askId: await options.taskService.askFor(taskId, questions) })),
  );

  server.registerTool(
    "stelis_wait",
    {
      description:
        "Wait up to 25 seconds for the named Run or Ask. Pass an Ask ID to collect human answers under data.answers. A pending result means no Outcome arrived; call again while the agent session remains active, or resume the session later with the same durable ID. A failed Outcome is returned as data and is not a tool error.",
      inputSchema: waitInput,
      outputSchema: waitOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ taskId, timeoutMs }, context) =>
      runTool(warn, async () => {
        const waited = await waitForKnownTask(
          options.taskService,
          taskId,
          timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS,
          context,
        );
        return result(
          waited.status === "timeout"
            ? { taskId, status: "pending" as const }
            : { taskId, status: waited.status, data: waited.data },
        );
      }),
  );

  return server;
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
  return {
    content: [{ type: "text", text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent: structuredContent as Record<string, unknown>,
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
