import { GitPullRequest } from "lucide-react";
import type { Range, TreeFile } from "../../../../events/schema.ts";
import { findFile, replacedBy, withoutRanges, type PatchFile } from "../../shared/patch-model.ts";
import { inCategory, live, rangesOf, treeFiles } from "../../store/chunks.ts";
import { chunkViews, currentReview, patchFiles } from "../../store/selectors.ts";
import type { State } from "../../store/state.ts";
import { useCommands, useStore } from "../../store/store.ts";
import { useTheme } from "../../shared/theme.ts";
import { Tree } from "../Tree.tsx";

export interface ReviewTabData {
  left: PatchFile[];
  tree: TreeFile[];
  done: TreeFile[];
  count: number;
}

export function reviewTab(state: State): ReviewTabData {
  const { files } = patchFiles(state);
  const left = withoutRanges(files, doneRanges(state));
  const tree = treeFiles(currentReview(state), files);
  return {
    left,
    tree,
    done: tree.filter((file) => !findFile(left, file.part, file.path)),
    count: left.length,
  };
}

export function reviewDiff(state: State): PatchFile | undefined {
  const { selected } = state.sidebar;
  return selected && findFile(patchFiles(state).files, selected.part, selected.path);
}

export function doneRanges(state: State): Range[] {
  const marked = rangesOf(inCategory(live(chunkViews(state)), "done"));
  return [...marked, ...replacedBy(patchFiles(state).files, marked)];
}

function PullRequestItem() {
  const pullRequest = useStore((state) => currentReview(state)?.pullRequest);
  const open = useStore((state) => state.sidebar.pullRequest);
  const { OpenPullRequest } = useCommands();
  if (!pullRequest) {
    return null;
  }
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
  const { tree, done } = useStore(reviewTab);
  const { pullRequest, selected } = useStore((state) => state.sidebar);
  const { SelectFile } = useCommands();
  const theme = useTheme();
  return (
    <>
      <PullRequestItem />
      {tree.length ? (
        <Tree
          files={tree}
          done={done}
          selected={pullRequest ? undefined : selected?.treePath}
          active={!pullRequest}
          style={theme.treeStyles}
          onSelect={(file) => SelectFile({ file })}
        />
      ) : (
        <p className="empty">No files in review.</p>
      )}
    </>
  );
}
