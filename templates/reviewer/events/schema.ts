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
