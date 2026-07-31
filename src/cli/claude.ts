// `orchid claude`: claim a task and open an interactive `claude` on it, with the
// generated prompt as the session's first message.

import { spawn } from "node:child_process";
import { claimTask, type ClaimOptions } from "./claim.js";
import { taskPrompt, type TaskSnapshot } from "./prompt.js";
import { CliError, EXIT_FAILURE, request, resolveBaseUrl } from "./shared.js";

const BINARY = "claude";

export async function claude(
  tokens: readonly string[],
  options: ClaimOptions = {},
): Promise<void> {
  // Resolved before the claim: once "claimed" is printed the signal handlers
  // below must already be one synchronous step away, not behind another await.
  const baseUrl = await resolveBaseUrl(options.server);
  const claimed = await claimTask("claude", tokens, options);
  const prompt = taskPrompt(claimed);
  console.log(`claimed ${claimed.taskId}  ${claimed.taskType}`);

  // The session's exit code is this command's: what happened in there is the
  // only thing that happened after the claim.
  process.exitCode = await session(prompt, claimed, baseUrl);
}

function session(prompt: string, claimed: TaskSnapshot, baseUrl: string): Promise<number> {
  // The terminal is the session's from here on, so nothing is piped or captured.
  const child = spawn(BINARY, [prompt], { stdio: "inherit" });

  // Ctrl-C reaches the whole foreground group, the session included. This
  // process ignores it while the session runs, leaving it to decide what an
  // interrupt means: the default action would take the wrapper down and leave a
  // session holding a terminal nobody is waiting on.
  const ignore = () => {};
  process.on("SIGINT", ignore);

  // SIGTERM is how a supervisor — `orchid start` taking down a launched worker —
  // ends this process. Dying with it would leave the task claimed, with nobody
  // working it and `claim` unable to re-offer it, so the task is failed back
  // before exiting. `on` with a guard rather than `once`: a repeated SIGTERM
  // while the hand-back is in flight must not kill the process under it.
  let terminating = false;
  const terminate = () => {
    if (terminating) return;
    terminating = true;
    child.kill("SIGTERM");
    void handBack(baseUrl, claimed.taskId);
  };
  process.on("SIGTERM", terminate);

  return new Promise((resolve, reject) => {
    const release = () => {
      process.off("SIGINT", ignore);
      process.off("SIGTERM", terminate);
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

// The report a terminated worker leaves behind: the task's onFail event, with
// the reason. Exits when done — the in-flight request is what holds the process
// open past the session's own exit.
async function handBack(baseUrl: string, taskId: string): Promise<void> {
  try {
    await request(baseUrl, `/api/tasks/${encodeURIComponent(taskId)}/fail`, {
      method: "POST",
      body: { data: { reason: "The worker session was terminated before it finished." } },
    });
    console.error(`\n${taskId} failed: the session was terminated.`);
  } catch (err) {
    console.error(
      `\nTerminated, and ${taskId} could not be failed back ` +
        `(${err instanceof Error ? err.message : String(err)}). ` +
        `Hand it back with \`orchid fail --task ${taskId} --data '{"reason": "…"}'\`.`,
    );
  }
  process.exit(EXIT_FAILURE);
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
