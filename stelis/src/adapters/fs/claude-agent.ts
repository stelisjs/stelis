import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ClaudeAgentConfig } from "../../core/config/definitions/agents.js";

function serversOf(file: string): string[] {
  const { mcpServers = {} } = JSON.parse(readFileSync(file, "utf8")) as {
    mcpServers?: Record<string, unknown>;
  };
  return Object.keys(mcpServers);
}

export function resolveClaudeAgent(
  config: ClaudeAgentConfig,
  root: string,
): ClaudeAgentConfig {
  const { pluginDirs = [], mcpConfig = [], allowedTools = [] } = config;
  const cwd = config.cwd === undefined ? undefined : resolve(root, config.cwd);
  const project = cwd === undefined ? undefined : join(cwd, ".mcp.json");
  const own = project !== undefined && existsSync(project) ? [project] : [];
  return {
    ...config,
    ...(cwd === undefined ? {} : { cwd }),
    pluginDirs: pluginDirs.map((path) => resolve(root, path)),
    mcpConfig: [...mcpConfig.map((path) => resolve(root, path)), ...own],
    allowedTools: [
      ...allowedTools,
      ...own.flatMap(serversOf).map((server) => `mcp__${server}`),
    ],
  };
}
