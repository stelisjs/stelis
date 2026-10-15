import type { RequestStatus } from "../../../../events/projection.ts";
import { findFile, onlyRanges, type PatchFile } from "../../shared/patch-model.ts";
import {
  inCategory,
  live,
  rangesOf,
  requestDot,
  treeFiles,
  type ChunkView,
  type TreeFile,
} from "../../store/chunks.ts";
import { useChunks, usePatches, useReview } from "../../store/hooks.ts";
import { useReviewer } from "../../store/store.ts";
import { ChunkTab } from "../ChunkTab.tsx";

export interface ExplainTabData {
  chunks: ChunkView[];
  shown: PatchFile[];
  tree: TreeFile[];
  count: number;
  dot?: RequestStatus;
}

export function useExplainTab(): ExplainTabData {
  const review = useReview();
  const { files } = usePatches();
  const chunks = inCategory(useChunks(), "explain");
  const shown = onlyRanges(files, rangesOf(live(chunks)));
  return {
    chunks,
    shown,
    tree: treeFiles(review, shown),
    count: chunks.length,
    dot: requestDot(chunks),
  };
}

export function useExplainDiff(): PatchFile | undefined {
  const { state } = useReviewer();
  const { shown } = useExplainTab();
  const { selected } = state.sidebar;
  return selected && findFile(shown, selected.part, selected.path);
}

export function ExplainTab() {
  return <ChunkTab name="explain" tab={useExplainTab()} />;
}
