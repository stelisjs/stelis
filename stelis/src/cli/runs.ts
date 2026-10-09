// `stelis runs`: every run, whatever its status.

import { formatRows, inputSummary } from "./task-format.js";
import type { TaskView } from "../tasks/task-view.js";
import { request, resolveBaseUrl } from "./shared.js";

export interface RunsOptions {
  type?: string;
  server?: string;
}

export async function runs(options: RunsOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const query = options.type === undefined ? "" : `?type=${encodeURIComponent(options.type)}`;
  const body = await request<{ tasks: TaskView[] }>(baseUrl, `/api/tasks${query}`);
  print(body?.tasks ?? []);
}

function print(runs: readonly TaskView[]): void {
  if (runs.length === 0) {
    console.log("no runs match.");
    return;
  }

  for (const line of formatRows([
    ["RUN", "TYPE", "STATUS", "INPUT"],
    ...runs.map((run) => [run.taskId, run.taskType, run.status, inputSummary(run.input)]),
  ])) {
    console.log(line);
  }
}
