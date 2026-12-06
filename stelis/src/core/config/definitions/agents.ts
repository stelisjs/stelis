import type { SessionOptions } from "../../sessions/definitions/session.js";

/** What every Claude session of the app starts with; a session adds to the lists and replaces the rest. */
export interface ClaudeAgentConfig extends SessionOptions {
  /** Where a session works without a directory of its own. Its `.mcp.json` goes to `claude`, and the session may call that file's servers. */
  cwd?: string;
  /** Each goes to `--plugin-dir`; a relative path is from the app's root. */
  pluginDirs?: readonly string[];
  /** Each file goes to `--mcp-config`; a relative path is from the app's root. */
  mcpConfig?: readonly string[];
  /** Claude Code tools a session uses without asking. */
  allowedTools?: readonly string[];
}

export interface AgentsConfig {
  claude?: ClaudeAgentConfig;
}
