// How a task reads in a terminal: the one-line summary of its input, and the
// command that takes it. Shared by `orchid start`'s pending list and
// `orchid tasks`.

import type { TaskStatus } from "../tasks/task-board.js";
import { isReservedTaskType } from "../tasks/task.js";

// The fields the output reads off a task: a `TaskState`, narrowed to what a line
// of terminal output needs, and so also what survives the trip over HTTP.
export interface TaskView {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
}

// A reserved type is work for a human — an `orchid.ask` is answered, not handed
// to an agent — so the hint names the command that can take it.
export function commandHint(task: TaskView): string {
  const command = isReservedTaskType(task.taskType) ? "answer" : "claude";
  return `orchid ${command} ${task.taskId}`;
}

// Enough of a value to tell two tasks apart. Long and multi-line values — a
// task's `prompt` and `context` above all — are collapsed to one line and cut
// rather than shown whole, which would bury the list.
const SUMMARY_VALUE_LIMIT = 40;

export function inputSummary(input: Record<string, unknown>): string {
  return summaryRecord(input, 0) ?? "{}";
}

// One level of nesting, which is what an ask's `questions` needs; anything
// deeper is left out rather than wrapped over the line it is summarising.
function summaryValue(value: unknown, depth: number): string | undefined {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return summaryString(value);
  if (depth === 0 && isRecord(value)) return summaryRecord(value, depth + 1);
  return undefined;
}

function summaryRecord(record: Record<string, unknown>, depth: number): string | undefined {
  const fields = Object.entries(record)
    .map(([field, value]) => [field, summaryValue(value, depth)] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
    .map(([field, value]) => `${field}: ${value}`);
  return fields.length === 0 ? undefined : `{ ${fields.join(", ")} }`;
}

function summaryString(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return JSON.stringify(
    collapsed.length <= SUMMARY_VALUE_LIMIT
      ? collapsed
      : `${collapsed.slice(0, SUMMARY_VALUE_LIMIT)}…`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Pads a grid into aligned columns. The last cell of a row is left as it is, so a
// summary column carries no trailing space.
export function formatRows(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 0, cell.length);
    });
  }
  return rows.map((row) =>
    row
      .map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column])))
      .join("  "),
  );
}
