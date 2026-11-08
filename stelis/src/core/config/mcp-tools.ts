import type { BotTool as McpTool } from "../bots/bot.js";
import { isToolWorkflow, toolName, toolTrigger } from "../bots/bot.js";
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
    const name = toolName(tool);
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || name.startsWith("stelis_")) {
      throw new TypeError(
        `MCP tool name "${name}" must use 1-128 letters, digits, underscores, dots or hyphens and cannot start with "stelis_".`,
      );
    }
    if (names.has(name)) throw new TypeError(`MCP tool name "${name}" is declared twice.`);
    names.add(name);
    const { schema } = inspectInputSchema(toolTrigger(tool).schema);
    if (schema.type !== undefined && schema.type !== "object") {
      throw new TypeError(`MCP tool "${name}" must accept an object input.`);
    }
  }
}
