import type { RequestStatus } from "../../../../events/projection.ts";
import type { TreeFile } from "../../../../events/schema.ts";
import { findFile, onlyRanges, type PatchFile } from "../../shared/patch-model.ts";
import {
  inCategory,
  live,
  rangesOf,
  requestDot,
  treeFiles,
  type ChunkView,
} from "../../store/chunks.ts";
import { chunkViews, currentReview, patchFiles } from "../../store/selectors.ts";
import type { State } from "../../store/state.ts";
import { useStore } from "../../store/store.ts";
import { ChunkTab } from "../ChunkTab.tsx";

export interface RefactorTabData {
  chunks: ChunkView[];
  shown: PatchFile[];
  tree: TreeFile[];
  count: number;
  dot?: RequestStatus;
}

export function refactorTab(state: State): RefactorTabData {
  const review = currentReview(state);
  const { files } = patchFiles(state);
  const chunks = inCategory(chunkViews(state), "refactor");
  const shown = onlyRanges(files, rangesOf(live(chunks)));
  return {
    chunks,
    shown,
    tree: treeFiles(review, shown),
    count: chunks.length,
    dot: requestDot(chunks),
  };
}

export function refactorDiff(state: State): PatchFile | undefined {
  const { shown } = refactorTab(state);
  const { selected } = state.sidebar;
  return selected && findFile(shown, selected.part, selected.path);
}

export function RefactorTab() {
  return <ChunkTab name="refactor" tab={useStore(refactorTab)} />;
}
