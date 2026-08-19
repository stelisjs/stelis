// Starting a command in a PTY and taking it down again: the mechanics every
// host that owns PTYs shares.
//
// A command is one shell string, run through `sh -c`, so a config declares what
// a human would type: pipes, redirections, `FOO=bar` prefixes and all. The shell
// in front is what makes shutdown a process-group affair. A sole simple command
// is exec'd by the shell, which then disappears, so a signal to the group is a
// signal to the program itself; a compound string (`a && b`, `a | b`) keeps the
// shell alive in front, and shells do not forward SIGTERM to their foreground
// child. Signalling the group reaches both shapes.

import type { IPty } from "node-pty";

// What a PTY starts as until a terminal tells it otherwise via `resize`.
export const DEFAULT_COLS = 80;
export const DEFAULT_ROWS = 24;

export interface ShellPtyOptions {
  // One shell string.
  command: string;
  // Appended positionally (`"$@"`), never spliced into the string: an argument
  // with a space or a quote in it still arrives as one argument.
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
  // `"$@"` is left out when there is nothing to append: appended to a string
  // ending in `&` or a comment it would be a syntax error rather than a no-op.
  const script = args.length === 0 ? command : `${command} "$@"`;
  return pty.spawn("/bin/sh", ["-c", script, "sh", ...args], {
    name: "xterm-256color",
    cols: cols ?? DEFAULT_COLS,
    rows: rows ?? DEFAULT_ROWS,
    cwd,
    env,
  });
}

// The PTY child is a session leader, so its pid is also its process group id and
// a negated pid reaches everything started under it. `IPty.kill` signals that
// one pid, which a shell in front would not pass on to the program it is
// waiting for. Killing an already-exited group throws, since racing SIGKILL against
// a clean exit is expected, not an error.
export function killProcessGroup(proc: IPty | undefined, signal: NodeJS.Signals): void {
  if (!proc) return;
  try {
    process.kill(-proc.pid, signal);
  } catch {
    // Gone, or a platform without process groups: the pid is the best that is left.
    try {
      proc.kill(signal);
    } catch {
      // Already gone.
    }
  }
}
