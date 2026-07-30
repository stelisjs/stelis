// `orchid claude`: claim a task and open an interactive `claude` on it, with the
// generated prompt as the session's first message.

import { spawn } from "node:child_process";
import { claimTask, type ClaimOptions } from "./claim.js";
import { taskPrompt, type TaskSnapshot } from "./prompt.js";
import { CliError, EXIT_FAILURE } from "./shared.js";

const BINARY = "claude";

export async function claude(
  tokens: readonly string[],
  options: ClaimOptions = {},
): Promise<void> {
  const claimed = await claimTask(BINARY, tokens, options);
  const prompt = taskPrompt(claimed);
  console.log(`claimed ${claimed.taskId}  ${claimed.taskType}`);

  // The session's exit code is this command's: what happened in there is the
  // only thing that happened after the claim.
  process.exitCode = await session(prompt, claimed);
}

function session(prompt: string, claimed: TaskSnapshot): Promise<number> {
  // The terminal is the session's from here on, so nothing is piped or captured.
  const child = spawn(BINARY, [prompt], { stdio: "inherit" });

  return new Promise((resolve, reject) => {
    child.on("error", (err: NodeJS.ErrnoException) => {
      // The task is claimed either way, so a missing binary must not lose the
      // prompt it was claimed for.
      if (err.code === "ENOENT") {
        reject(
          new CliError(
            [
              `No \`${BINARY}\` on PATH, so nothing was opened — but ${claimed.taskId} is claimed.`,
              `Paste this into a session of your own, or complete the task with \`orchid fail --task ${claimed.taskId}\`.`,
              "",
              prompt,
            ].join("\n"),
          ),
        );
        return;
      }
      reject(err);
    });
    // A session killed by a signal reports no code, and it did not finish
    // cleanly either.
    child.on("exit", (code) => resolve(code ?? EXIT_FAILURE));
  });
}
