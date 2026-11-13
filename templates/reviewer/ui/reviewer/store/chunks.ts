import type { Chunk, RequestStatus, Review } from "../../../events/projection.ts";
import type { Category, Part, Range, TreeFile } from "../../../events/schema.ts";
import type { PatchFile } from "../shared/patch-model.ts";

export interface ChunkView {
  chunk: Chunk;
  stale: boolean;
  status?: RequestStatus;
}

export function inCategory(views: readonly ChunkView[], category: Category): ChunkView[] {
  return views.filter((view) => view.chunk.category === category);
}

export function live(views: readonly ChunkView[]): ChunkView[] {
  return views.filter((view) => !view.stale);
}

export function rangesOf(views: readonly ChunkView[]): Range[] {
  return views.flatMap((view) => view.chunk.ranges);
}

export function inFile(views: readonly ChunkView[], file: { part: Part; path: string }) {
  return views.filter((view) =>
    view.chunk.ranges.some((range) => range.part === file.part && range.file === file.path),
  );
}

export function treeFile(review: Review | undefined, part: Part, path: string): TreeFile {
  return { part, path, treePath: review?.mode === "working" ? `${part}/${path}` : path };
}

export function treeFiles(review: Review | undefined, files: readonly PatchFile[]): TreeFile[] {
  return files.map(({ part, path }) => treeFile(review, part, path));
}

export function requestDot(
  views: readonly { status?: RequestStatus }[],
): RequestStatus | undefined {
  const statuses = new Set(views.map((view) => view.status));
  if (statuses.has("requested") || statuses.has("running")) {
    return "running";
  }
  if (statuses.has("failed")) {
    return "failed";
  }
  return statuses.has("done") ? "done" : undefined;
}
