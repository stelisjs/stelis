import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FolderMcp } from "../../core/sessions/definitions/session.js";
import { SESSION_MCP_SERVER } from "../../core/sessions/services/session-launcher.js";
import { claudeServerTools } from "../../core/bots/definitions/bot.js";
import { reason } from "../../shared/reason.js";

export function readFolderMcp(folder: string): FolderMcp | undefined {
  const file = join(folder, ".mcp.json");
  if (!existsSync(file)) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${reason(error)}`);
  }
  const mcpServers =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { mcpServers?: unknown }).mcpServers
      : undefined;
  if (mcpServers === undefined) {
    return undefined;
  }
  if (
    typeof mcpServers !== "object" ||
    mcpServers === null ||
    Array.isArray(mcpServers)
  ) {
    throw new Error(`${file}: mcpServers must be an object.`);
  }
  const { [SESSION_MCP_SERVER]: replaced, ...servers } = mcpServers as Record<
    string,
    unknown
  >;
  const names = Object.keys(servers);
  if (names.length === 0) {
    return undefined;
  }
  return {
    config:
      replaced === undefined ? file : JSON.stringify({ mcpServers: servers }),
    allowedTools: names.map(claudeServerTools),
  };
}
