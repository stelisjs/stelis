import type { Category } from "../../../events/schema.ts";
import type { PatchFile } from "../shared/patch-model.ts";
import { explainDiff } from "../sidebar/explain/ExplainTab.tsx";
import { refactorDiff } from "../sidebar/refactor/RefactorTab.tsx";
import { reviewDiff } from "../sidebar/review/ReviewTab.tsx";
import type { ChunkView } from "../store/chunks.ts";
import { chunkViews, currentReview, patchFiles } from "../store/selectors.ts";
import type { State } from "../store/state.ts";
import { useStore } from "../store/store.ts";
import { ChunkPane } from "./ChunkPane.tsx";
import { DiffPane } from "./DiffPane.tsx";

export interface Diff {
  key: string;
  category: Category;
  file?: PatchFile;
}

export function openChunk(state: State): ChunkView | undefined {
  return chunkViews(state).find((view) => view.chunk.chunkId === state.main.openChunkId);
}

export function currentDiff(state: State): Diff | undefined {
  const { tab, selected, inDone } = state.sidebar;
  if (!selected) return undefined;
  const key = `${state.app.reviewId}:${tab}:${selected.treePath}:${inDone}`;
  if (tab === "explain") return { key, category: tab, file: explainDiff(state) };
  if (tab === "refactor") return { key, category: tab, file: refactorDiff(state) };
  return { key, category: inDone ? "done" : "review", file: reviewDiff(state) };
}

function Body() {
  const review = useStore(currentReview);
  const { ready, error } = useStore(patchFiles);
  const open = useStore(openChunk);
  const diff = useStore(currentDiff);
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
