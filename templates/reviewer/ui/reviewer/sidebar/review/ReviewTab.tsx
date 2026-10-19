import { GitPullRequest } from "lucide-react";
import type { TreeFile } from "../../../../events/schema.ts";
import {
  acceptRanges,
  applyOnly,
  findFile,
  onlyRanges,
  withoutRanges,
  type PatchFile,
} from "../../shared/patch-model.ts";
import { inCategory, live, rangesOf, treeFiles, type ChunkView } from "../../store/chunks.ts";
import { chunkViews, currentReview, patchFiles } from "../../store/selectors.ts";
import type { State } from "../../store/state.ts";
import { useCommands, useStore } from "../../store/store.ts";
import { useTheme } from "../../shared/theme.ts";
import { DONE_HEIGHT } from "../../store/state.ts";
import { Resizer } from "../Resizer.tsx";
import { Tree } from "../Tree.tsx";

export interface ReviewTabData {
  left: PatchFile[];
  done: PatchFile[];
  tree: TreeFile[];
  doneTree: TreeFile[];
  count: number;
}

export function reviewTab(state: State): ReviewTabData {
  const review = currentReview(state);
  const { files } = patchFiles(state);
  const chunks = chunkViews(state);
  const left = withoutRanges(files, doneRanges(chunks));
  const done = onlyRanges(files, doneRanges(chunks));
  return {
    left,
    done,
    tree: treeFiles(review, left),
    doneTree: treeFiles(review, done),
    count: left.length,
  };
}

export function reviewDiff(state: State): PatchFile | undefined {
  const { files } = patchFiles(state);
  const chunks = chunkViews(state);
  const tab = reviewTab(state);
  const { selected, inDone } = state.sidebar;
  if (!selected) return undefined;
  const pick = (list: readonly PatchFile[]) => findFile(list, selected.part, selected.path);
  const whole = pick(files);
  if (!whole) return undefined;
  if (inDone) return pick(tab.done) && applyOnly([whole], doneRanges(chunks))[0];
  return pick(tab.left) && acceptRanges([whole], doneRanges(chunks))[0];
}

function doneRanges(chunks: readonly ChunkView[]) {
  return rangesOf(inCategory(live(chunks), "done"));
}

function PullRequestItem() {
  const pullRequest = useStore((state) => currentReview(state)?.pullRequest);
  const open = useStore((state) => state.sidebar.pullRequest);
  const { OpenPullRequest } = useCommands();
  if (!pullRequest) return null;
  return (
    <button
      className={open ? "pull-request-item active" : "pull-request-item"}
      aria-pressed={open}
      onClick={OpenPullRequest}
      title={pullRequest.title}
    >
      <GitPullRequest size={14} aria-hidden />
      <span className="count">#{pullRequest.number}</span>
      <span className="tab-label">{pullRequest.title}</span>
    </button>
  );
}

export function ReviewTab() {
  const { tree, doneTree } = useStore(reviewTab);
  const { inDone, pullRequest, doneHeight } = useStore((state) => state.sidebar);
  const { ResizeDone, SelectFile } = useCommands();
  const theme = useTheme();
  return (
    <>
      <PullRequestItem />
      {tree.length ? (
        <Tree
          files={tree}
          active={!inDone && !pullRequest}
          style={theme.treeStyles}
          onSelect={(file) => SelectFile({ file, inDone: false })}
        />
      ) : (
        <p className="empty">No files in review.</p>
      )}
      {doneTree.length > 0 && (
        <section className="done" aria-labelledby="done-title" style={{ height: doneHeight }}>
          <Resizer
            className="done-resizer"
            label="Resize done"
            axis="y"
            size={doneHeight}
            bounds={DONE_HEIGHT}
            onResize={(next) => ResizeDone({ height: next })}
          />
          <h2 id="done-title" className="section-title">
            Done <span className="count">{doneTree.length}</span>
          </h2>
          <Tree
            files={doneTree}
            active={inDone}
            style={theme.treeStyles}
            onSelect={(file) => SelectFile({ file, inDone: true })}
          />
        </section>
      )}
    </>
  );
}
