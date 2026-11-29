import type { BotTool as McpTool } from "../../bots/definitions/bot.js";
import { toolName } from "../../bots/definitions/bot.js";
import {
  isCommandDef,
  isQueryDef,
} from "../../eventsourcing/definitions/command.js";
import { inspectInputSchema } from "../../runs/services/schema-inspection.js";

export type { McpTool };

export interface StelisMcpConfig {
  tools: readonly McpTool[];
}

const CHANNEL_TOOL_NAMES = ["sendMessage", "getMessage", "getMessages"];

export function validateMcpTools(tools: readonly McpTool[]): void {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool || (!isCommandDef(tool) && !isQueryDef(tool))) {
      throw new TypeError("MCP tools must be commands or queries.");
    }
    const name = toolName(tool);
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || name.startsWith("stelis_")) {
      throw new TypeError(
        `MCP tool name "${name}" must use 1-128 letters, digits, underscores, dots or hyphens and cannot start with "stelis_".`,
      );
    }
    if (CHANNEL_TOOL_NAMES.includes(name)) {
      throw new TypeError(
        `MCP tool name "${name}" is taken by the built-in channel tool of that name.`,
      );
    }
    if (names.has(name)) {
      throw new TypeError(`MCP tool name "${name}" is declared twice.`);
    }
    names.add(name);
    const { schema } = inspectInputSchema(tool.schema);
    if (schema.type !== undefined && schema.type !== "object") {
      throw new TypeError(`MCP tool "${name}" must accept an object input.`);
    }
  }
}
