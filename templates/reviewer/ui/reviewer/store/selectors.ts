import { latestRequest, type Review } from "../../../events/projection.ts";
import type { Range } from "../../../events/schema.ts";
import { isStale, type PatchFile } from "../shared/patch-model.ts";
import type { ChunkView } from "./chunks.ts";
import type { Question, State } from "./state.ts";

export function currentReview(state: State): Review | undefined {
  const { reviewId } = state.app;
  return reviewId ? state.reviews.reviews[reviewId] : undefined;
}

export function reviewsByDate(state: State): Review[] {
  return Object.values(state.reviews.reviews).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

const NO_FILES: PatchFile[] = [];

export function patchFiles(state: State): { ready: boolean; files: PatchFile[]; error?: string } {
  const { snapshotId, status, files, error } = state.patches;
  const ready =
    snapshotId !== undefined &&
    snapshotId === currentReview(state)?.snapshot?.snapshotId &&
    status !== "reading";
  return ready ? { ready, files, error } : { ready, files: NO_FILES };
}

export function chunkViews(state: State): ChunkView[] {
  const { ready, files } = patchFiles(state);
  return Object.values(currentReview(state)?.chunks ?? {}).map((chunk) => ({
    chunk,
    stale: ready && chunk.ranges.some((range) => isStale(files, range)),
    status: latestRequest(chunk)?.status,
  }));
}

export function selectedRanges(state: State): Range[] {
  const { selection } = state.main;
  return selection.snapshotId === currentReview(state)?.snapshot?.snapshotId
    ? selection.ranges
    : [];
}

export function openQuestion(state: State): Question | undefined {
  const { question } = state.main;
  return question?.snapshotId === currentReview(state)?.snapshot?.snapshotId ? question : undefined;
}
