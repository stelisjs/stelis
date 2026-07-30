// `orchid claude`: claim a task and open an interactive `claude` on it, with the
// generated prompt as the session's first message.

import { spawn } from "node:child_process";
import { claimTask, type ClaimOptions } from "./claim.js";
import { taskPrompt, type TaskSnapshot } from "./prompt.js";
import { CliError, EXIT_FAILURE } from "./shared.js";

const BINARY = "claude";

// Ctrl-C reaches the whole foreground group, the session included. This process
// ignores both while the session runs, leaving it to decide what an interrupt
// means: the default action would take the wrapper down and leave a session
// holding a terminal nobody is waiting on.
const SESSION_SIGNALS = ["SIGINT", "SIGTERM"] as const;

export async function claude(
  tokens: readonly string[],
  options: ClaimOptions = {},
): Promise<void> {
  const claimed = await claimTask("claude", tokens, options);
  const prompt = taskPrompt(claimed);
  console.log(`claimed ${claimed.taskId}  ${claimed.taskType}`);

  // The session's exit code is this command's: what happened in there is the
  // only thing that happened after the claim.
  process.exitCode = await session(prompt, claimed);
}

function session(prompt: string, claimed: TaskSnapshot): Promise<number> {
  // The terminal is the session's from here on, so nothing is piped or captured.
  const child = spawn(BINARY, [prompt], { stdio: "inherit" });
  const ignore = () => {};
  for (const signal of SESSION_SIGNALS) process.on(signal, ignore);

  return new Promise((resolve, reject) => {
    const release = () => {
      for (const signal of SESSION_SIGNALS) process.off(signal, ignore);
    };
    child.on("error", (err: NodeJS.ErrnoException) => {
      release();
      reject(unopened(err, prompt, claimed.taskId));
    });
    // A session killed by a signal reports no code, and it did not finish
    // cleanly either.
    child.on("exit", (code) => {
      release();
      resolve(code ?? EXIT_FAILURE);
    });
  });
}

// Nothing was opened, and the task is claimed regardless — so the failure
// carries the prompt it was claimed for rather than losing it.
function unopened(
  err: NodeJS.ErrnoException,
  prompt: string,
  taskId: string,
): CliError {
  const cause =
    err.code === "ENOENT"
      ? `No \`${BINARY}\` on PATH`
      : `\`${BINARY}\` could not be started (${err.message})`;
  return new CliError(
    [
      `${cause}, so nothing was opened — but ${taskId} is claimed.`,
      "Paste this into a session of your own, or hand the task back with " +
        `\`orchid fail --task ${taskId} --data '{"reason": "…"}'\`.`,
      "",
      prompt,
    ].join("\n"),
  );
}
