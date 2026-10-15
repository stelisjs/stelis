import type { Category } from "../../../events/schema.ts";
import type { PatchFile } from "../shared/patch-model.ts";
import { useExplainDiff, useExplainTab } from "../sidebar/explain/ExplainTab.tsx";
import { useRefactorDiff, useRefactorTab } from "../sidebar/refactor/RefactorTab.tsx";
import { useReviewDiff } from "../sidebar/review/ReviewTab.tsx";
import { inCategory, type ChunkView } from "../store/chunks.ts";
import { useChunks, usePatches, useReview } from "../store/hooks.ts";
import { useReviewer } from "../store/store.ts";
import { ChunkPane } from "./ChunkPane.tsx";
import { DiffPane } from "./DiffPane.tsx";

export interface Diff {
  key: string;
  category: Category;
  file?: PatchFile;
  chunks: ChunkView[];
  readOnly: boolean;
}

export function useOpenChunk(): ChunkView | undefined {
  const { state } = useReviewer();
  const chunks = useChunks();
  return chunks.find((view) => view.chunk.chunkId === state.main.openChunkId);
}

export function useDiff(): Diff | undefined {
  const { state } = useReviewer();
  const chunks = useChunks();
  const reviewDiff = useReviewDiff();
  const explain = useExplainTab();
  const explainDiff = useExplainDiff();
  const refactor = useRefactorTab();
  const refactorDiff = useRefactorDiff();
  const { tab, selected, inDone } = state.sidebar;
  if (!selected) return undefined;
  const key = `${state.app.reviewId}:${tab}:${selected.treePath}:${inDone}`;
  if (tab === "explain")
    return { key, category: tab, file: explainDiff, chunks: explain.chunks, readOnly: false };
  if (tab === "refactor")
    return { key, category: tab, file: refactorDiff, chunks: refactor.chunks, readOnly: false };
  const category = inDone ? "done" : "review";
  return {
    key,
    category,
    file: reviewDiff,
    chunks: inCategory(chunks, category),
    readOnly: inDone,
  };
}

function Body() {
  const review = useReview();
  const { ready, error } = usePatches();
  const open = useOpenChunk();
  const diff = useDiff();
  if (!review) return <p className="empty">Open a review: pick a repository with the + button.</p>;
  if (!review.snapshot)
    return (
      <p className="empty">
        {review.loadError ? "The diff did not load." : "Press reload to load the diff."}
      </p>
    );
  if (error)
    return (
      <p className="empty" role="alert">
        {error}
      </p>
    );
  if (!ready) return <p className="empty">Reading the patch…</p>;
  if (open) return <ChunkPane view={open} />;
  if (!diff) return <p className="empty">Select a file in the tree.</p>;
  return <DiffPane key={diff.key} diff={diff} />;
}

export function MainPane() {
  return (
    <main className="main">
      <Body />
    </main>
  );
}
