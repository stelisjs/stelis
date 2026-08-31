// `stelis tasks`: every task the filters match, whatever its status, with the
// command that takes each pending one.

import { parseFlags } from "./args.js";
import { taskFilters, taskQueryString } from "./filters.js";
import { commandHint, type TaskView } from "../tasks/task-view.js";
import { formatRows, inputSummary } from "./task-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface TasksOptions {
  type?: string;
  server?: string;
  // `--wait`: block until a claimable match exists rather than listing what does.
  wait?: boolean;
}

// No git inference here, unlike `claim`: a list narrowed by the checkout would
// answer something other than what was asked.
export async function tasks(tokens: readonly string[], options: TasksOptions = {}): Promise<void> {
  const { positionals, flags } = parseFlags(tokens);
  if (positionals.length > 0) {
    throw new CliError(
      `\`stelis tasks\` takes no arguments (got "${positionals[0]}"). ` +
        `Narrow it with --type <type> or --<field> <value>.`,
    );
  }

  const filters = taskFilters(flags, { type: options.type });
  const baseUrl = await resolveBaseUrl(options.server);
  const query = taskQueryString(filters);

  if (options.wait) {
    print([await waitForPending(baseUrl, query)]);
    return;
  }

  const body = await request<{ tasks: TaskView[] }>(baseUrl, `/api/tasks${query}`);
  print(body?.tasks ?? []);
}

/**
 * Blocks until a task the filters match is claimable. The endpoint answers 204
 * once its own wait elapses, which means "ask again" rather than "no work", so
 * the poll re-enters, and a dispatch landing in between is still waiting for it.
 */
async function waitForPending(baseUrl: string, query: string): Promise<TaskView> {
  const path = `/api/tasks/wait${query}`;
  for (;;) {
    const body = await request<{ task: TaskView }>(baseUrl, path);
    if (body !== undefined) return body.task;
  }
}

function print(tasks: readonly TaskView[]): void {
  if (tasks.length === 0) {
    console.log("no tasks match.");
    return;
  }

  const [header, ...lines] = formatRows([
    ["TASK", "TYPE", "STATUS", "INPUT"],
    ...tasks.map((task) => [task.taskId, task.taskType, task.status, inputSummary(task.input)]),
  ]);
  console.log(header);
  tasks.forEach((task, index) => {
    console.log(lines[index]);
    if (task.status === "pending") console.log(`    → ${commandHint(task)}`);
  });
}
