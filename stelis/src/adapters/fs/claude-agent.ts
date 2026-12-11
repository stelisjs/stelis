import { resolve } from "node:path";
import type { ClaudeAgentConfig } from "../../core/config/definitions/agents.js";

export function resolveClaudeAgent(
  config: ClaudeAgentConfig,
  root: string,
): ClaudeAgentConfig {
  const { pluginDirs = [], mcpConfig = [], allowedTools = [] } = config;
  return {
    ...config,
    ...(config.cwd === undefined ? {} : { cwd: resolve(root, config.cwd) }),
    pluginDirs: pluginDirs.map((path) => resolve(root, path)),
    mcpConfig: mcpConfig.map((path) => resolve(root, path)),
    allowedTools,
  };
}
