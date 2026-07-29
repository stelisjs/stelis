// `orchid claim`: take one pending task and print what a session needs to work
// it, for a human who brings their own.

import { parseFlags } from "./args.js";
import { claimBody, taskFilters } from "./filters.js";
import { inferGitContext } from "./git-context.js";
import { ApiError, CliError, EXIT_NO_PENDING_TASK, request, resolveBaseUrl } from "./shared.js";

export interface ClaimOptions {
  type?: string;
  server?: string;
  // `--no-git-context`: select on the typed flags alone.
  gitContext?: boolean;
}

// `ClaimedTask` as it arrives over HTTP.
interface Claimed {
  taskId: string;
  taskType: string;
  input: Record<string, unknown>;
}

export async function claim(tokens: readonly string[], options: ClaimOptions = {}): Promise<void> {
  const { positionals, flags } = parseFlags(tokens);
  if (positionals.length > 1) {
    throw new CliError(
      `\`orchid claim\` takes one task id (got "${positionals[0]}" and "${positionals[1]}").`,
    );
  }
  const taskId = positionals[0];

  const filters = taskFilters(flags, {
    type: options.type,
    gitContext: options.gitContext === false ? undefined : await inferGitContext(),
  });
  const baseUrl = await resolveBaseUrl(options.server);

  let claimed: Claimed | undefined;
  try {
    claimed = await request<Claimed>(baseUrl, "/api/tasks/claim", {
      method: "POST",
      body: claimBody(taskId, filters),
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === "no_pending_task") {
      // Nothing pending is the ordinary answer to a polling worker loop, not a
      // failure to report — hence its own exit code and a message worth ignoring.
      // A task the caller named and cannot have is a plain failure: a loop that
      // read it as "nothing to do" would poll forever on a typo.
      if (taskId === undefined) throw new CliError("no pending task", EXIT_NO_PENDING_TASK);
      throw new CliError(err.message);
    }
    throw err;
  }
  if (claimed === undefined) throw new CliError("The server answered the claim with no task.");

  console.log(`claimed ${claimed.taskId}  ${claimed.taskType}`);
  console.log("");
  console.log(prompt(claimed.input));
}

// What to paste into a session. Worker instructions travel as ordinary input
// fields, so a task's own `prompt` and `context` are it; a task naming neither is
// printed whole rather than summarised, since nothing else says what to do.
function prompt(input: Record<string, unknown>): string {
  const sections = ["prompt", "context"]
    .map((field) => input[field])
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  return sections.length > 0 ? sections.join("\n\n") : JSON.stringify(input, null, 2);
}
