import { formatRows, recordSummary } from "./run-format.js";
import type { RunStatus } from "../core/runs/projections/run-fold.js";
import type { RunView } from "../core/runs/projections/run-view.js";
import { ListRuns, ReadRun } from "../core/system/commands/stelis-commands.js";
import { query, resolveBaseUrl } from "./shared.js";

export interface RunsOptions {
  type?: string;
  server?: string;
}

interface RunDetail {
  runId: string;
  runType: string;
  status: RunStatus;
  tags: Record<string, unknown>;
  correlationId: string;
  startedAt: string;
  startedPosition: number;
  data?: Record<string, unknown>;
}

export async function runs(
  runId: string | undefined,
  options: RunsOptions = {},
): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const id = runId?.trim();
  if (id !== undefined && id !== "") {
    const { run } = await query<{ run: RunDetail }>(
      baseUrl,
      ReadRun.create({ runId: id }),
    );
    printDetail(run);
    return;
  }
  const { runs: list } = await query<{ runs: RunView[] }>(
    baseUrl,
    ListRuns.create({ type: options.type }),
  );
  printList(list);
}

function printList(runs: readonly RunView[]): void {
  if (runs.length === 0) {
    console.log("no runs match.");
    return;
  }

  for (const line of formatRows([
    ["RUN", "TYPE", "STATUS", "TAGS"],
    ...runs.map((run) => [
      run.runId,
      run.runType,
      run.status,
      recordSummary(run.tags),
    ]),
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
  if (typeof detail.tags.commandId === "string") {
    rows.push(["command", detail.tags.commandId]);
  }
  for (const line of formatRows(rows)) {
    console.log(line);
  }

  printJson("tags", detail.tags);
  if (detail.data !== undefined) {
    printJson("outcome", detail.data);
  }

  console.log();
  console.log(`session output: stelis logs ${detail.runId}`);
}

function printJson(label: string, value: Record<string, unknown>): void {
  console.log(`${label}:`);
  for (const line of JSON.stringify(value, null, 2).split("\n")) {
    console.log(`  ${line}`);
  }
}
