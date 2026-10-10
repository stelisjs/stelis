import type { IPty } from "node-pty";

export const DEFAULT_COLS = 80;
export const DEFAULT_ROWS = 24;

export interface ShellPtyOptions {
  command: string;
  args?: readonly string[];
  cwd: string;
  env: Record<string, string>;
  cols?: number;
  rows?: number;
}

export function spawnShellPty(
  pty: typeof import("node-pty"),
  { command, args = [], cwd, env, cols, rows }: ShellPtyOptions,
): IPty {
  const script = args.length === 0 ? command : `${command} "$@"`;
  return pty.spawn("/bin/sh", ["-c", script, "sh", ...args], {
    name: "xterm-256color",
    cols: cols ?? DEFAULT_COLS,
    rows: rows ?? DEFAULT_ROWS,
    cwd,
    env,
  });
}

export function killProcessGroup(proc: IPty | undefined, signal: NodeJS.Signals): void {
  if (!proc) return;
  try {
    process.kill(-proc.pid, signal);
  } catch {
    try {
      proc.kill(signal);
    } catch {
      return;
    }
  }
}
