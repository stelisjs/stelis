import type { BotTool as McpTool } from "../bots/bot.js";
import { isToolWorkflow, toolTrigger } from "../bots/bot.js";
import { isCommandDef, isQueryDef } from "../events/command.js";
import { inspectInputSchema } from "../runs/schema-inspection.js";

export type { McpTool };

export interface StelisMcpConfig {
  tools: readonly McpTool[];
}

export function validateMcpTools(tools: readonly McpTool[]): void {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool || (!isCommandDef(tool) && !isQueryDef(tool) && !isToolWorkflow(tool))) {
      throw new TypeError(
        "MCP tools must be commands, queries or workflows with command triggers.",
      );
    }
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name) || tool.name.startsWith("stelis_")) {
      throw new TypeError(
        `MCP tool name "${tool.name}" must use 1-128 letters, digits, underscores, dots or hyphens and cannot start with "stelis_".`,
      );
    }
    if (names.has(tool.name))
      throw new TypeError(`MCP tool name "${tool.name}" is declared twice.`);
    names.add(tool.name);
    const { schema } = inspectInputSchema(toolTrigger(tool).schema);
    if (schema.type !== undefined && schema.type !== "object") {
      throw new TypeError(`MCP tool "${tool.name}" must accept an object input.`);
    }
  }
}
