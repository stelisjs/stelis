export interface DiffLine {
  change: "kept" | "added" | "removed";
  text: string;
}

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        a[i] === b[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ change: "kept", text: a[i++] ?? "" });
      j++;
    } else if (
      j < b.length &&
      (i === a.length || at(i, j + 1) >= at(i + 1, j))
    ) {
      lines.push({ change: "added", text: b[j++] ?? "" });
    } else {
      lines.push({ change: "removed", text: a[i++] ?? "" });
    }
  }
  return lines;
}
