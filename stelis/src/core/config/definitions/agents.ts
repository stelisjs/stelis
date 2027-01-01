import type { SessionOptions } from "../../sessions/definitions/session.js";

/** What every Claude session of the app starts with; a session adds to the lists and replaces the rest. */
export interface ClaudeAgentConfig extends SessionOptions {
  /** Where a session works without a directory of its own. */
  cwd?: string;
  /** Each goes to `--plugin-dir`; a relative path is from the app's root. */
  pluginDirs?: readonly string[];
  /** Each file goes to `--mcp-config`; a relative path is from the app's root. */
  mcpConfig?: readonly string[];
  /** Claude Code tools a session uses without asking. */
  allowedTools?: readonly string[];
  /** What starts Claude Code, before its flags; a function gets the folder the session works in. Without it, `claude` on this machine. */
  command?: string | ((session: { cwd?: string }) => string);
  /** The name a session reaches this machine by when Claude Code does not run on it, such as `host.docker.internal`; a function gets the folder the session works in. */
  host?: string | ((session: { cwd?: string }) => string | undefined);
  /** Runs before a session starts, which waits for it; it gets the folder the session works in. */
  prepare?: (session: { cwd?: string }) => Promise<void>;
}

export function claudeCommand(
  agent: Pick<ClaudeAgentConfig, "command"> | undefined,
  cwd: string | undefined,
): string {
  const command = agent?.command ?? "claude";
  return typeof command === "function"
    ? command(cwd === undefined ? {} : { cwd })
    : command;
}

export async function prepareSession(
  agent: Pick<ClaudeAgentConfig, "prepare"> | undefined,
  cwd: string | undefined,
): Promise<void> {
  await agent?.prepare?.(cwd === undefined ? {} : { cwd });
}

/** `url`, which is this machine's own, as a session of `agent` reaches it. */
export function urlForSession(
  agent: Pick<ClaudeAgentConfig, "host"> | undefined,
  url: string,
  cwd: string | undefined,
): string {
  const host =
    typeof agent?.host === "function"
      ? agent.host(cwd === undefined ? {} : { cwd })
      : agent?.host;
  if (host === undefined || url === "") {
    return url;
  }
  const reached = new URL(url);
  reached.hostname = host;
  return reached.origin + (reached.pathname === "/" ? "" : reached.pathname);
}

export interface AgentsConfig {
  claude?: ClaudeAgentConfig;
}
