import { z } from "zod";

export const Mode = z.enum(["working", "commit", "range", "pr"]);
export type Mode = z.infer<typeof Mode>;
export const Refs = z.object({
  commit: z.string().min(1).optional(),
  base: z.string().min(1).optional(),
  head: z.string().min(1).optional(),
  pr: z.number().int().positive().optional(),
});
export type Refs = z.infer<typeof Refs>;

export function gitHubRepo(input: string): string | undefined {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      input.trim(),
    );
  const [, owner = "", name = ""] = match ?? [];
  if (!match || /^\.+$/.test(owner) || /^\.+$/.test(name)) return undefined;
  return `${owner}/${name}`;
}
export const Part = z.enum(["staged", "unstaged", "diff"]);
export type Part = z.infer<typeof Part>;
export const Side = z.enum(["additions", "deletions"]);
export type Side = z.infer<typeof Side>;
export const Category = z.enum(["review", "done", "agent"]);
export type Category = z.infer<typeof Category>;
export const Range = z
  .object({
    part: Part,
    file: z.string().min(1),
    side: Side,
    start: z.number().int().positive(),
    end: z.number().int().positive(),
    lines: z.array(z.string()).min(1),
  })
  .refine((range) => range.end >= range.start, "A range ends at or after its start.");
export type Range = z.infer<typeof Range>;

const sameLines = (a: Range, b: Range) =>
  a.part === b.part && a.file === b.file && a.side === b.side;

export const GuideLocation = z
  .object({
    part: Part,
    file: z.string().min(1).describe("The file's path relative to the repo, as the diff names it."),
    side: Side.describe(
      "additions for lines of the new version, deletions for lines the change removed.",
    ),
    start: z.number().int().positive().describe("The first line number on that side."),
    end: z.number().int().positive().describe("The last line number on that side."),
  })
  .refine((location) => location.end >= location.start, "A location ends at or after its start.");
export type GuideLocation = z.infer<typeof GuideLocation>;

export function overlaps(a: Range, b: Range): boolean {
  return sameLines(a, b) && a.start <= b.end && b.start <= a.end;
}

export function withoutLines(ranges: readonly Range[], removed: readonly Range[]): Range[] {
  return ranges.flatMap((range) => {
    const kept: Range[] = [];
    range.lines.forEach((line, index) => {
      const number = range.start + index;
      if (
        removed.some((gone) => sameLines(gone, range) && number >= gone.start && number <= gone.end)
      )
        return;
      const last = kept.at(-1);
      if (last && last.end === number - 1) {
        last.end = number;
        last.lines.push(line);
      } else kept.push({ ...range, start: number, end: number, lines: [line] });
    });
    return kept.filter((piece) => piece.lines.some((line) => !line.startsWith(" ")));
  });
}
export const FileSummary = z.object({
  path: z.string().min(1),
  previousPath: z.string().min(1).optional(),
  status: z.enum(["added", "modified", "deleted", "renamed", "binary"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export type FileSummary = z.infer<typeof FileSummary>;
export const Tree = z.union([z.enum(["index", "worktree"]), z.string().regex(/^[0-9a-f]{40,64}$/)]);
export type Tree = z.infer<typeof Tree>;
export const PartSnapshot = z.object({
  part: Part,
  patchFile: z.string().min(1),
  files: z.array(FileSummary),
  trees: z.object({ deletions: Tree, additions: Tree }),
});
export type PartSnapshot = z.infer<typeof PartSnapshot>;
export const PullRequest = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  author: z.string(),
  base: z.string().min(1),
  head: z.string().min(1),
});
export type PullRequest = z.infer<typeof PullRequest>;

export const BOT = "agent";
export const GUIDE_BOT = "guide";

export function modeParts(mode: Mode): Part[] {
  return mode === "working" ? ["staged", "unstaged"] : ["diff"];
}

export const Tab = z.enum(["review", "agent"]);
export type Tab = z.infer<typeof Tab>;
export const Prefs = z.object({
  diffStyle: z.enum(["split", "unified"]),
  unmodified: z.enum(["show", "hide"]),
  theme: z.enum(["system", "light", "dark"]),
  guides: z.enum(["show", "hide"]),
});
export type Prefs = z.infer<typeof Prefs>;
export const TreeFile = z.object({ treePath: z.string(), part: Part, path: z.string() });
export type TreeFile = z.infer<typeof TreeFile>;
export const LineSelection = z.object({
  side: Side,
  start: z.number().int().positive(),
  end: z.number().int().positive(),
  bothSides: z.boolean().optional(),
});
export type LineSelection = z.infer<typeof LineSelection>;
export const RepoRefs = z.object({
  branches: z.array(z.string()),
  commits: z.array(z.object({ sha: z.string(), subject: z.string() })),
  pulls: z.array(z.object({ number: z.number(), title: z.string() })),
});
export type RepoRefs = z.infer<typeof RepoRefs>;
export const PartPatch = z.object({ part: Part, patch: z.string() });
export type PartPatch = z.infer<typeof PartPatch>;
export const Origin = z.union([z.object({ part: Part, side: Side }), z.literal("disk")]);
export type Origin = z.infer<typeof Origin>;
export const DefinitionLookup = z.object({
  reviewId: z.uuid(),
  snapshotId: z.uuid(),
  origin: Origin,
  path: z.string().min(1),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});
export type DefinitionLookup = z.infer<typeof DefinitionLookup>;
export const DefinitionTarget = z.object({
  path: z.string().min(1),
  inRepo: z.boolean(),
  origin: Origin,
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  endColumn: z.number().int().positive(),
  text: z.string(),
});
export type DefinitionTarget = z.infer<typeof DefinitionTarget>;
