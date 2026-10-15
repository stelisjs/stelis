import {
  acceptRanges,
  applyOnly,
  findFile,
  onlyRanges,
  withoutRanges,
  type PatchFile,
} from "../../shared/patch-model.ts";
import {
  inCategory,
  live,
  rangesOf,
  treeFiles,
  type ChunkView,
  type TreeFile,
} from "../../store/chunks.ts";
import { useChunks, usePatches, useReview } from "../../store/hooks.ts";
import { useReviewer } from "../../store/store.ts";
import { Tree } from "../Tree.tsx";

export interface ReviewTabData {
  left: PatchFile[];
  done: PatchFile[];
  tree: TreeFile[];
  doneTree: TreeFile[];
  count: number;
}

export function useReviewTab(): ReviewTabData {
  const review = useReview();
  const { files } = usePatches();
  const chunks = useChunks();
  const left = withoutRanges(files, sortedOut(chunks));
  const done = onlyRanges(files, doneRanges(chunks));
  return {
    left,
    done,
    tree: treeFiles(review, left),
    doneTree: treeFiles(review, done),
    count: left.length,
  };
}

export function useReviewDiff(): PatchFile | undefined {
  const { state } = useReviewer();
  const { files } = usePatches();
  const chunks = useChunks();
  const tab = useReviewTab();
  const { selected, inDone } = state.sidebar;
  if (!selected) return undefined;
  const pick = (list: readonly PatchFile[]) => findFile(list, selected.part, selected.path);
  const whole = pick(files);
  if (!whole) return undefined;
  if (inDone) return pick(tab.done) && applyOnly([whole], doneRanges(chunks))[0];
  return pick(tab.left) && acceptRanges([whole], sortedOut(chunks))[0];
}

function sortedOut(chunks: readonly ChunkView[]) {
  return rangesOf(live(chunks).filter((view) => view.chunk.category !== "review"));
}

function doneRanges(chunks: readonly ChunkView[]) {
  return rangesOf(inCategory(live(chunks), "done"));
}

export function ReviewTab() {
  const { state, dispatch, theme } = useReviewer();
  const { tree, doneTree } = useReviewTab();
  const { inDone } = state.sidebar;
  return (
    <>
      {tree.length ? (
        <Tree
          files={tree}
          active={!inDone}
          style={theme.treeStyles}
          onSelect={(file) => dispatch({ type: "fileSelected", file, inDone: false })}
        />
      ) : (
        <p className="empty">No files in review.</p>
      )}
      {doneTree.length > 0 && (
        <section className="done" aria-labelledby="done-title">
          <h2 id="done-title" className="section-title">
            Done <span className="count">{doneTree.length}</span>
          </h2>
          <Tree
            files={doneTree}
            active={inDone}
            style={theme.treeStyles}
            onSelect={(file) => dispatch({ type: "fileSelected", file, inDone: true })}
          />
        </section>
      )}
    </>
  );
}
