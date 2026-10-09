// `stelis runs [run-id]`: every run, whatever its status, or one run in full,
// the folded state behind a list's summary line, and where to read what its
// session wrote.

import { formatRows, inputSummary } from "./run-format.js";
import type { RunStatus } from "../runs/run-fold.js";
import type { RunView } from "../runs/run-view.js";
import { request, resolveBaseUrl } from "./shared.js";

export interface RunsOptions {
  type?: string;
  server?: string;
}

// A RunState as `GET /api/runs/:id` serves it: JSON, so the start time is a
// string.
interface RunDetail {
  runId: string;
  runType: string;
  status: RunStatus;
  input: Record<string, unknown>;
  workflowId?: string;
  correlationId: string;
  startedAt: string;
  startedPosition: number;
  data?: Record<string, unknown>;
}

export async function runs(runId: string | undefined, options: RunsOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const id = runId?.trim();
  if (id !== undefined && id !== "") {
    const body = await request<{ run: RunDetail }>(baseUrl, `/api/runs/${encodeURIComponent(id)}`);
    if (body !== undefined) printDetail(body.run);
    return;
  }
  const query = options.type === undefined ? "" : `?type=${encodeURIComponent(options.type)}`;
  const body = await request<{ runs: RunView[] }>(baseUrl, `/api/runs${query}`);
  printList(body?.runs ?? []);
}

function printList(runs: readonly RunView[]): void {
  if (runs.length === 0) {
    console.log("no runs match.");
    return;
  }

  for (const line of formatRows([
    ["RUN", "TYPE", "STATUS", "INPUT"],
    ...runs.map((run) => [run.runId, run.runType, run.status, inputSummary(run.input)]),
  ])) {
    console.log(line);
  }
}

function printDetail(detail: RunDetail): void {
  const rows: string[][] = [
    ["run", detail.runId],
    ["type", detail.runType],
    ["status", detail.status],
    ["started", detail.startedAt],
    ["correlation", detail.correlationId],
  ];
  if (detail.workflowId !== undefined) rows.push(["workflow", detail.workflowId]);
  for (const line of formatRows(rows)) console.log(line);

  printJson("input", detail.input);
  if (detail.data !== undefined) printJson("outcome", detail.data);

  console.log();
  console.log(`session output: stelis logs ${detail.runId}`);
}

function printJson(label: string, value: Record<string, unknown>): void {
  console.log(`${label}:`);
  for (const line of JSON.stringify(value, null, 2).split("\n")) {
    console.log(`  ${line}`);
  }
}
