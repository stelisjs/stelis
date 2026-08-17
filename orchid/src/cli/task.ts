// `orchid task`: one run in full — the folded state behind a task list's
// summary line, and where to read what its session wrote.

import type { TaskStatus } from "../tasks/task-fold.js";
import { formatRows } from "./task-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface TaskOptions {
  server?: string;
}

const USAGE = "orchid task <task-id>";

// A TaskState as `GET /api/tasks/:id` serves it: JSON, so the dispatch time is
// a string.
interface TaskDetail {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
  pipelineId?: string;
  correlationId: string;
  dispatchedAt: string;
  dispatchPosition: number;
  claimedBy?: string;
  data?: Record<string, unknown>;
}

export async function task(
  taskId: string | undefined,
  options: TaskOptions = {},
): Promise<void> {
  const id = taskId?.trim();
  if (id === undefined || id === "") throw new CliError(`Usage: ${USAGE}`);

  const baseUrl = await resolveBaseUrl(options.server);
  const body = await request<{ task: TaskDetail }>(
    baseUrl,
    `/api/tasks/${encodeURIComponent(id)}`,
  );
  if (body !== undefined) print(body.task);
}

function print(detail: TaskDetail): void {
  const rows: string[][] = [
    ["task", detail.taskId],
    ["type", detail.taskType],
    ["status", detail.status],
    ["dispatched", detail.dispatchedAt],
    ["correlation", detail.correlationId],
  ];
  if (detail.pipelineId !== undefined) rows.push(["pipeline", detail.pipelineId]);
  if (detail.claimedBy !== undefined) rows.push(["claimed by", detail.claimedBy]);
  for (const line of formatRows(rows)) console.log(line);

  printJson("input", detail.input);
  if (detail.data !== undefined) printJson("outcome", detail.data);

  console.log();
  console.log(`session output: orchid logs ${detail.taskId}`);
}

function printJson(label: string, value: Record<string, unknown>): void {
  console.log(`${label}:`);
  for (const line of JSON.stringify(value, null, 2).split("\n")) {
    console.log(`  ${line}`);
  }
}
