import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { BotTool as McpTool } from "../bots/bot.js";
import { parseToolInput } from "../bots/bot.js";
import type { BotToolResult, ChatWorkflows } from "../bots/chat-service.js";
import { isCommandDef } from "../event-store/command.js";
import type { AppendOptions, EventLog } from "../event-store/event-log.js";
import { inspectInputSchema } from "../tasks/schema-inspection.js";
import { ToolInputError } from "../tasks/errors.js";

export type { McpTool };

export interface StelisMcpConfig {
  tools: readonly McpTool[];
}

// These names share the endpoint with Stelis's built-in tools.
export function validateMcpTools(tools: readonly McpTool[]): void {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool || (!isCommandDef(tool) && !isCommandDef(tool.trigger))) {
      throw new TypeError("MCP tools must be commands or workflows with command triggers.");
    }
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name) || tool.name.startsWith("stelis_")) {
      throw new TypeError(
        `MCP tool name "${tool.name}" must use 1-128 letters, digits, underscores, dots or hyphens and cannot start with "stelis_".`,
      );
    }
    if (names.has(tool.name))
      throw new TypeError(`MCP tool name "${tool.name}" is declared twice.`);
    names.add(tool.name);
    const { schema } = inspectInputSchema((isCommandDef(tool) ? tool : tool.trigger).schema);
    if (schema.type !== undefined && schema.type !== "object") {
      throw new TypeError(`MCP tool "${tool.name}" must accept an object input.`);
    }
  }
}

export function mcpToolInput(tool: McpTool): StandardSchemaWithJSON {
  const command = isCommandDef(tool) ? tool : tool.trigger;
  const { schema } = inspectInputSchema(command.schema);
  return {
    "~standard": {
      version: 1,
      vendor: "stelis",
      // The command execution path validates the original input. Do not apply
      // Zod transforms here and then validate their output a second time.
      validate: (value) => ({ value }),
      jsonSchema: { input: () => schema, output: () => schema },
    },
  };
}

export async function runProjectTool(
  tool: McpTool,
  input: unknown,
  log: EventLog,
  router: ChatWorkflows,
  metadata: AppendOptions,
  signal: AbortSignal,
): Promise<BotToolResult> {
  const parsed = parseToolInput(tool, input);
  if (!parsed.success) throw new ToolInputError(tool.name, parsed.issues);
  const [command] = await log.append(
    { kind: "command", type: (isCommandDef(tool) ? tool : tool.trigger).name, payload: input },
    metadata,
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const cancelled = AbortSignal.any([signal, controller.signal]);
  try {
    if (isCommandDef(tool)) {
      const { command: _, ...outcome } = await router.awaitCommand(command!, cancelled);
      return { commandId: command!.id, ...outcome };
    }
    const instance = await router.instanceFor(command!.id, cancelled);
    if (instance === undefined)
      throw new Error(`Workflow "${tool.name}" did not start for command ${command!.id}.`);
    return { commandId: command!.id, workflowId: instance.workflowId };
  } finally {
    clearTimeout(timer);
  }
}
