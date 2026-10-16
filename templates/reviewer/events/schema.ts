import { z } from "zod";

export const Mode = z.enum(["working", "commit", "range"]);
export type Mode = z.infer<typeof Mode>;
export const Refs = z.object({
  commit: z.string().min(1).optional(),
  base: z.string().min(1).optional(),
  head: z.string().min(1).optional(),
});
export type Refs = z.infer<typeof Refs>;
export const Part = z.enum(["staged", "unstaged", "diff"]);
export type Part = z.infer<typeof Part>;
export const Side = z.enum(["additions", "deletions"]);
export type Side = z.infer<typeof Side>;
export const Category = z.enum(["review", "done", "explain", "refactor"]);
export type Category = z.infer<typeof Category>;
export const RequestKind = z.enum(["explain", "refactor"]);
export type RequestKind = z.infer<typeof RequestKind>;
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
export const FileSummary = z.object({
  path: z.string().min(1),
  previousPath: z.string().min(1).optional(),
  status: z.enum(["added", "modified", "deleted", "renamed", "binary"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export type FileSummary = z.infer<typeof FileSummary>;
export const PartSnapshot = z.object({
  part: Part,
  patchFile: z.string().min(1),
  files: z.array(FileSummary),
});
export type PartSnapshot = z.infer<typeof PartSnapshot>;

export const BOTS: Record<RequestKind, string> = { explain: "explainer", refactor: "refactorer" };

export function modeParts(mode: Mode): Part[] {
  return mode === "working" ? ["staged", "unstaged"] : ["diff"];
}

export function kindOf(category: Category): RequestKind | undefined {
  return category === "explain" || category === "refactor" ? category : undefined;
}

export const Tab = z.enum(["review", "explain", "refactor"]);
export type Tab = z.infer<typeof Tab>;
export const Prefs = z.object({
  diffStyle: z.enum(["split", "unified"]),
  unmodified: z.enum(["show", "hide"]),
  theme: z.enum(["system", "light", "dark"]),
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
});
export type RepoRefs = z.infer<typeof RepoRefs>;
export const PartPatch = z.object({ part: Part, patch: z.string() });
export type PartPatch = z.infer<typeof PartPatch>;
