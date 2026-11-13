import type { Part, Range, Side } from "../../../events/schema.ts";

export interface PatchLine {
  kind: "context" | "addition" | "deletion";
  text: string;
  oldNo?: number;
  newNo?: number;
  oldAt: number;
  newAt: number;
  noNewline?: string;
  origin?: PatchLine;
  accepted?: boolean;
}
export interface PatchHunk {
  section: string;
  lines: PatchLine[];
}
export interface PatchFile {
  part: Part;
  path: string;
  previousPath?: string;
  header: string[];
  hunks: PatchHunk[];
}
export interface LineSelection {
  side: Side;
  start: number;
  end: number;
  bothSides?: boolean;
}
export interface DiffSide {
  text: string;
  lines: (PatchLine | undefined)[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const PREFIXES = { " ": "context", "+": "addition", "-": "deletion" } as const;

export const fileKey = (part: Part, path: string) => `${part}:${path}`;

export function parsePatch(part: Part, patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  const lines = patch.replace(/\n$/, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    if (!lines[i]!.startsWith("diff --git ")) {
      i++;
      continue;
    }
    const header = [lines[i++]!];
    while (
      i < lines.length &&
      !lines[i]!.startsWith("@@ ") &&
      !lines[i]!.startsWith("diff --git ")
    ) {
      header.push(lines[i++]!);
    }
    const hunks: PatchHunk[] = [];
    while (i < lines.length && lines[i]!.startsWith("@@ ")) {
      const parsed = parseHunk(lines, i);
      hunks.push(parsed.hunk);
      i = parsed.next;
    }
    files.push({ part, ...paths(header), header, hunks });
  }
  return files;
}

interface Cursor {
  oldAt: number;
  newAt: number;
  oldLeft: number;
  newLeft: number;
}

function hunkEnds(text: string, cursor: Cursor): boolean {
  if (text.startsWith("diff --git ") || text.startsWith("@@ ")) {
    return true;
  }
  return cursor.oldLeft <= 0 && cursor.newLeft <= 0 && !text.startsWith("\\");
}

function nextLine(text: string, cursor: Cursor): PatchLine {
  const kind = PREFIXES[text[0] as keyof typeof PREFIXES] ?? "context";
  const line: PatchLine = {
    kind,
    text: text === "" ? " " : text,
    oldAt: cursor.oldAt,
    newAt: cursor.newAt,
  };
  if (kind !== "addition") {
    line.oldNo = cursor.oldAt++;
    cursor.oldLeft--;
  }
  if (kind !== "deletion") {
    line.newNo = cursor.newAt++;
    cursor.newLeft--;
  }
  return line;
}

function parseHunk(lines: string[], at: number): { hunk: PatchHunk; next: number } {
  const match = HUNK.exec(lines[at]!)!;
  const oldLeft = match[2] === undefined ? 1 : Number(match[2]);
  const newLeft = match[4] === undefined ? 1 : Number(match[4]);
  const cursor: Cursor = {
    oldAt: Number(match[1]) + (oldLeft === 0 ? 1 : 0),
    newAt: Number(match[3]) + (newLeft === 0 ? 1 : 0),
    oldLeft,
    newLeft,
  };
  const hunk: PatchHunk = { section: match[5] ?? "", lines: [] };
  let i = at + 1;
  for (; i < lines.length && !hunkEnds(lines[i]!, cursor); i++) {
    const text = lines[i]!;
    const last = hunk.lines.at(-1);
    if (!text.startsWith("\\")) {
      hunk.lines.push(nextLine(text, cursor));
    } else if (last) {
      last.noNewline = text;
    }
  }
  return { hunk, next: i };
}

function unquote(path: string): string {
  if (!path.startsWith('"')) {
    return path;
  }
  return path
    .slice(1, -1)
    .replace(/\\([\\"tn])/g, (_, char: string) => ({ t: "\t", n: "\n" })[char] ?? char);
}

function paths(header: string[]): { path: string; previousPath?: string } {
  const value = (prefix: string) => {
    const line = header.find((candidate) => candidate.startsWith(prefix));
    return line === undefined ? undefined : unquote(line.slice(prefix.length).replace(/\t$/, ""));
  };
  const strip = (path: string | undefined) =>
    path === undefined || path === "/dev/null" ? undefined : path.replace(/^[ab]\//, "");
  const renamedTo = value("rename to ");
  const renamedFrom = value("rename from ");
  const newPath = renamedTo ?? strip(value("+++ "));
  const oldPath = renamedFrom ?? strip(value("--- "));
  const path = newPath ?? oldPath ?? gitLinePath(header[0]!);
  const previousPath = oldPath !== undefined && oldPath !== path ? oldPath : undefined;
  return previousPath === undefined ? { path } : { path, previousPath };
}

function gitLinePath(line: string): string {
  const rest = line.slice("diff --git ".length);
  if (rest.startsWith('"')) {
    return unquote(rest.slice(rest.lastIndexOf(' "') + 1)).slice(2);
  }
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest.slice(0, half).slice(2) === rest.slice(half + 1).slice(2)) {
    return rest.slice(half + 3);
  }
  return rest.slice(rest.lastIndexOf(" b/") + 3);
}

export function serializePatch(files: readonly PatchFile[]): string {
  const out: string[] = [];
  for (const file of files) {
    out.push(...file.header);
    for (const hunk of file.hunks) {
      out.push(hunkHeader(hunk));
      for (const line of hunk.lines) {
        out.push(line.text);
        if (line.noNewline) {
          out.push(line.noNewline);
        }
      }
    }
  }
  return out.length ? `${out.join("\n")}\n` : "";
}

function hunkHeader({ lines, section }: PatchHunk): string {
  const oldCount = lines.filter((line) => line.oldNo !== undefined).length;
  const newCount = lines.filter((line) => line.newNo !== undefined).length;
  const oldStart = lines[0]!.oldAt - (oldCount === 0 ? 1 : 0);
  const newStart = lines[0]!.newAt - (newCount === 0 ? 1 : 0);
  return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${section}`;
}

export function numberOn(line: PatchLine, side: Side): number | undefined {
  return side === "additions" ? line.newNo : line.oldNo;
}

export function definitionLookup(
  file: PatchFile,
  side: Side,
): { origin: { part: Part; side: Side }; path: string } {
  const path = side === "deletions" ? (file.previousPath ?? file.path) : file.path;
  return { origin: { part: file.part, side }, path };
}

export function covers(range: Range, part: Part, path: string, line: PatchLine): boolean {
  if (range.part !== part || range.file !== path) {
    return false;
  }
  const number = numberOn(line, range.side);
  return number !== undefined && number >= range.start && number <= range.end;
}

export function linesAt(file: PatchFile, side: Side, start: number, end: number): PatchLine[] {
  return file.hunks
    .flatMap((hunk) => hunk.lines)
    .filter((line) => {
      const number = numberOn(line, side);
      return number !== undefined && number >= start && number <= end;
    });
}

export function findFile(
  files: readonly PatchFile[],
  part: Part,
  path: string,
): PatchFile | undefined {
  return files.find((file) => file.part === part && file.path === path);
}

export function isStale(files: readonly PatchFile[], range: Range): boolean {
  const file = findFile(files, range.part, range.file);
  if (!file) {
    return true;
  }
  const current = linesAt(file, range.side, range.start, range.end).map((line) => line.text);
  return (
    current.length !== range.lines.length ||
    current.some((text, index) => text !== range.lines[index])
  );
}

function splitHunks(file: PatchFile, keep: (line: PatchLine) => boolean): PatchHunk[] {
  const hunks: PatchHunk[] = [];
  for (const hunk of file.hunks) {
    let run: PatchLine[] = [];
    const flush = () => {
      if (run.some((line) => line.kind !== "context")) {
        hunks.push({ section: hunks.length ? "" : hunk.section, lines: run });
      }
      run = [];
    };
    for (const line of hunk.lines) {
      if (keep(line)) {
        run.push(line);
      } else {
        flush();
      }
    }
    flush();
  }
  return hunks;
}

export function withoutRanges(files: readonly PatchFile[], ranges: readonly Range[]): PatchFile[] {
  return files.flatMap((file) => {
    if (!file.hunks.length) {
      return [file];
    }
    const hunks = splitHunks(
      file,
      (line) => !ranges.some((range) => covers(range, file.part, file.path, line)),
    );
    return hunks.length ? [{ ...file, hunks }] : [];
  });
}

export function replacedBy(files: readonly PatchFile[], ranges: readonly Range[]): Range[] {
  const replaced: Range[] = [];
  for (const file of files) {
    const done = (line: PatchLine) =>
      ranges.some((range) => covers(range, file.part, file.path, line));
    for (const hunk of file.hunks) {
      let run: PatchLine[] = [];
      const flush = () => {
        const added = run.filter((line) => line.kind === "addition");
        const removed = run.filter((line) => line.kind === "deletion" && !done(line));
        if (added.length && added.every(done) && removed.length) {
          replaced.push({
            part: file.part,
            file: file.path,
            side: "deletions",
            start: removed[0]!.oldNo!,
            end: removed.at(-1)!.oldNo!,
            lines: removed.map((line) => line.text),
          });
        }
        run = [];
      };
      for (const line of hunk.lines) {
        if (line.kind === "context") {
          flush();
        } else {
          run.push(line);
        }
      }
      flush();
    }
  }
  return replaced;
}

type Fate = "keep" | "unchanged" | "drop";

function rewriteChanges(
  files: readonly PatchFile[],
  fate: (file: PatchFile, line: PatchLine) => Fate,
): PatchFile[] {
  return files.map((file) => ({
    ...file,
    hunks: file.hunks.flatMap((hunk) => {
      const first = hunk.lines[0];
      if (!first) {
        return [];
      }
      const cursor = { oldAt: first.oldAt, newAt: first.newAt };
      const lines = hunk.lines.flatMap((line): PatchLine[] => {
        const kept = line.kind === "context" ? "keep" : fate(file, line);
        if (kept === "drop") {
          return [];
        }
        const shown: PatchLine =
          kept === "unchanged"
            ? {
                kind: "context",
                text: ` ${line.text.slice(1)}`,
                oldAt: 0,
                newAt: 0,
                accepted: true,
                origin: line.origin ?? line,
              }
            : { kind: line.kind, text: line.text, oldAt: 0, newAt: 0, origin: line };
        if (line.noNewline) {
          shown.noNewline = line.noNewline;
        }
        shown.oldAt = cursor.oldAt;
        shown.newAt = cursor.newAt;
        if (shown.kind !== "addition") {
          shown.oldNo = cursor.oldAt++;
        }
        if (shown.kind !== "deletion") {
          shown.newNo = cursor.newAt++;
        }
        return [shown];
      });
      return lines.length ? [{ ...hunk, lines }] : [];
    }),
  }));
}

export function acceptOthers(files: readonly PatchFile[], ranges: readonly Range[]): PatchFile[] {
  return rewriteChanges(files, (file, line) => {
    if (ranges.some((range) => covers(range, file.part, file.path, line))) {
      return "keep";
    }
    return line.kind === "deletion" ? "drop" : "unchanged";
  });
}

export const HUNK_GAP = "";

export function diffSides(file: PatchFile): { original: DiffSide; modified: DiffSide } {
  const original: (PatchLine | undefined)[] = [];
  const modified: (PatchLine | undefined)[] = [];
  file.hunks.forEach((hunk, index) => {
    if (index > 0) {
      original.push(undefined);
      modified.push(undefined);
    }
    for (const line of hunk.lines) {
      if (line.kind !== "addition") {
        original.push(line);
      }
      if (line.kind !== "deletion") {
        modified.push(line);
      }
    }
  });
  const side = (lines: (PatchLine | undefined)[]): DiffSide => ({
    text: lines.map((line) => (line ? line.text.slice(1) : HUNK_GAP)).join("\n"),
    lines,
  });
  return { original: side(original), modified: side(modified) };
}

export interface GutterChange {
  line: number;
  kind: "added" | "deleted";
}

const gutterCache = new WeakMap<PatchFile, GutterChange[]>();

export function gutterChanges(file: PatchFile): GutterChange[] {
  const cached = gutterCache.get(file);
  if (cached) {
    return cached;
  }
  const changes: GutterChange[] = [];
  for (const { kind, newNo, newAt } of file.hunks.flatMap((hunk) => hunk.lines)) {
    if (kind === "addition") {
      changes.push({ line: newNo!, kind: "added" });
    } else if (kind === "deletion" && changes.at(-1)?.line !== newAt) {
      changes.push({ line: newAt, kind: "deleted" });
    }
  }
  gutterCache.set(file, changes);
  return changes;
}

export interface LineSpan {
  startLineNumber: number;
  endLineNumberExclusive: number;
}
export interface ChangeBlock {
  original: LineSpan;
  modified: LineSpan;
}

const emptySpan = (at: number): LineSpan => ({ startLineNumber: at, endLineNumberExclusive: at });

export function changeBlocks(file: PatchFile): ChangeBlock[] {
  const blocks: ChangeBlock[] = [];
  let original = 1;
  let modified = 1;
  file.hunks.forEach((hunk, index) => {
    if (index > 0) {
      original++;
      modified++;
    }
    let block: ChangeBlock | undefined;
    for (const line of hunk.lines) {
      if (line.kind === "context") {
        block = undefined;
        original++;
        modified++;
        continue;
      }
      if (!block) {
        block = { original: emptySpan(original), modified: emptySpan(modified) };
        blocks.push(block);
      }
      if (line.kind === "deletion") {
        block.original.endLineNumberExclusive = ++original;
      } else {
        block.modified.endLineNumberExclusive = ++modified;
      }
    }
  });
  return blocks;
}

function selectedLines(
  file: PatchFile,
  selection: LineSelection,
): { side: Side; line: PatchLine }[] {
  const lo = Math.min(selection.start, selection.end);
  const hi = Math.max(selection.start, selection.end);
  const picked = linesAt(file, selection.side, lo, hi);
  if (!selection.bothSides) {
    return picked.map((line) => ({ side: selection.side, line }));
  }
  const first = picked[0];
  const last = picked.at(-1);
  if (!first || !last) {
    return [];
  }
  const lines = file.hunks.flatMap((hunk) => hunk.lines);
  return lines
    .slice(lines.indexOf(first), lines.indexOf(last) + 1)
    .map((line) => ({ side: line.kind === "deletion" ? "deletions" : "additions", line }));
}

export function rangesFromSelection(file: PatchFile, selection: LineSelection): Range[] {
  const ranges: Range[] = [];
  for (const side of ["deletions", "additions"] as const) {
    const lines = selectedLines(file, selection)
      .filter((entry) => entry.side === side && !entry.line.accepted)
      .map((entry) => entry.line.origin ?? entry.line);
    let current: Range | undefined;
    for (const line of lines) {
      const number = numberOn(line, side)!;
      if (current && number === current.end + 1) {
        current.end = number;
        current.lines.push(line.text);
      } else {
        current = {
          part: file.part,
          file: file.path,
          side,
          start: number,
          end: number,
          lines: [line.text],
        };
        ranges.push(current);
      }
    }
  }
  return ranges;
}

export function rangesPatch(ranges: readonly Range[]): string {
  const files = new Map<string, Range[]>();
  for (const range of ranges) {
    const key = fileKey(range.part, range.file);
    files.set(key, [...(files.get(key) ?? []), range]);
  }
  const out: string[] = [];
  for (const group of files.values()) {
    const path = group[0]!.file;
    out.push(`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`);
    for (const range of [...group].sort((a, b) => a.start - b.start)) {
      const removed = range.lines.filter((line) => line.startsWith("-")).length;
      const added = range.lines.filter((line) => line.startsWith("+")).length;
      const kept = range.lines.length - removed - added;
      out.push(
        `@@ -${range.start},${kept + removed} +${range.start},${kept + added} @@`,
        ...range.lines,
      );
    }
  }
  return out.length ? `${out.join("\n")}\n` : "";
}
