import { latestRequest, type Review } from "../../../events/projection.ts";
import type { Range } from "../../../events/schema.ts";
import { isStale, type PatchFile } from "../shared/patch-model.ts";
import type { ChunkView } from "./chunks.ts";
import type { Prefs } from "./reducer.ts";
import { useReviewer } from "./store.ts";

export function useReview(): Review | undefined {
  const { state } = useReviewer();
  const { reviewId } = state.app;
  return reviewId ? state.reviews.reviews[reviewId] : undefined;
}

export function useReviews(): Review[] {
  const { state } = useReviewer();
  return Object.values(state.reviews.reviews).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

const NO_FILES: PatchFile[] = [];

export function usePatches(): { ready: boolean; files: PatchFile[]; error?: string } {
  const { state } = useReviewer();
  const review = useReview();
  const { snapshotId, status, files, error } = state.patches;
  const ready =
    snapshotId !== undefined && snapshotId === review?.snapshot?.snapshotId && status !== "reading";
  return ready ? { ready, files, error } : { ready, files: NO_FILES };
}

export function useChunks(): ChunkView[] {
  const review = useReview();
  const { ready, files } = usePatches();
  return Object.values(review?.chunks ?? {}).map((chunk) => ({
    chunk,
    stale: ready && chunk.ranges.some((range) => isStale(files, range)),
    status: latestRequest(chunk)?.status,
  }));
}

export function usePrefs(): Prefs {
  return useReviewer().state.topbar.prefs;
}

export function useBasket(): Range[] {
  const { state } = useReviewer();
  const review = useReview();
  const { basket } = state.main;
  return basket.snapshotId === review?.snapshot?.snapshotId ? basket.ranges : [];
}
