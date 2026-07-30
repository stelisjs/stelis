// `orchid claim`: take one pending task and print what a session needs to work
// it, for a human who brings their own.

import { parseFlags } from "./args.js";
import { claimBody, taskFilters } from "./filters.js";
import { inferGitContext } from "./git-context.js";
import { taskPrompt, type TaskSnapshot } from "./prompt.js";
import { ApiError, CliError, EXIT_NO_PENDING_TASK, request, resolveBaseUrl } from "./shared.js";

export interface ClaimOptions {
  type?: string;
  server?: string;
  // `--no-git-context`: select on the typed flags alone.
  gitContext?: boolean;
}

export async function claim(tokens: readonly string[], options: ClaimOptions = {}): Promise<void> {
  const claimed = await claimTask("claim", tokens, options);

  console.log(`claimed ${claimed.taskId}  ${claimed.taskType}`);
  console.log("");
  console.log(taskPrompt(claimed));
}

/**
 * The claim itself, shared with `orchid claude`, which selects a task the same
 * way and then opens a session on it. `command` only names the caller in the
 * messages a bad command line earns.
 */
export async function claimTask(
  command: string,
  tokens: readonly string[],
  options: ClaimOptions = {},
): Promise<TaskSnapshot> {
  const { positionals, flags } = parseFlags(tokens);
  if (positionals.length > 1) {
    throw new CliError(
      `\`orchid ${command}\` takes one task id (got "${positionals[0]}" and "${positionals[1]}").`,
    );
  }
  const taskId = positionals[0];

  const filters = taskFilters(flags, {
    type: options.type,
    gitContext: options.gitContext === false ? undefined : await inferGitContext(),
  });
  const baseUrl = await resolveBaseUrl(options.server);

  let claimed: TaskSnapshot | undefined;
  try {
    claimed = await request<TaskSnapshot>(baseUrl, "/api/tasks/claim", {
      method: "POST",
      body: claimBody(taskId, filters),
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === "no_pending_task") {
      // A task the caller named and cannot have is a plain failure: a loop that
      // read it as "nothing to do" would poll forever on a typo.
      if (taskId === undefined) throw new CliError("no pending task", EXIT_NO_PENDING_TASK);
      throw new CliError(err.message);
    }
    throw err;
  }
  if (claimed === undefined) throw new CliError("The server answered the claim with no task.");
  return claimed;
}
