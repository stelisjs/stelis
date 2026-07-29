// `orchid tasks`: every task the filters match, whatever its status, with the
// command that takes each pending one.

import { parseFlags } from "./args.js";
import { taskFilters, taskQueryString } from "./filters.js";
import { commandHint, formatRows, inputSummary, type TaskView } from "./task-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface TasksOptions {
  type?: string;
  server?: string;
}

// No git inference here: a list that quietly left out this checkout's neighbours
// would be answering a question nobody asked.
export async function tasks(tokens: readonly string[], options: TasksOptions = {}): Promise<void> {
  const { positionals, flags } = parseFlags(tokens);
  if (positionals.length > 0) {
    throw new CliError(
      `\`orchid tasks\` takes no arguments (got "${positionals[0]}"). ` +
        `Narrow it with --type <type> or --<field> <value>.`,
    );
  }

  const filters = taskFilters(flags, { type: options.type });
  const baseUrl = await resolveBaseUrl(options.server);
  const body = await request<{ tasks: TaskView[] }>(
    baseUrl,
    `/api/tasks${taskQueryString(filters)}`,
  );

  print(body?.tasks ?? []);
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
