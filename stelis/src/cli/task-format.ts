// How a task reads in a terminal: the one-line summary of its input, and the
// grid it sits in. Shared by `stelis start`'s pending list and `stelis tasks`.

// Enough of a value to tell two tasks apart. Long and multi-line values, a
// task's `prompt` and `context` above all, are collapsed to one line and cut
// rather than shown whole, which would bury the list.
const SUMMARY_VALUE_LIMIT = 40;

export function inputSummary(input: Record<string, unknown>): string {
  return summaryRecord(input) ?? "{}";
}

// Nested values are left out to keep each task on one line.
function summaryValue(value: unknown): string | undefined {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return summaryString(value);
  return undefined;
}

function summaryRecord(record: Record<string, unknown>): string | undefined {
  const fields = Object.entries(record)
    .map(([field, value]) => [field, summaryValue(value)] as const)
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
