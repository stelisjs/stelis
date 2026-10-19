import type { RequestStatus } from "../../../../events/projection.ts";
import type { TreeFile } from "../../../../events/schema.ts";
import { applyOnly, findFile, onlyRanges, type PatchFile } from "../../shared/patch-model.ts";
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

export interface AgentTabData {
  chunks: ChunkView[];
  shown: PatchFile[];
  tree: TreeFile[];
  count: number;
  dot?: RequestStatus;
}

export function agentTab(state: State): AgentTabData {
  const review = currentReview(state);
  const { files } = patchFiles(state);
  const chunks = inCategory(chunkViews(state), "agent");
  const shown = onlyRanges(files, rangesOf(live(chunks)));
  return {
    chunks,
    shown,
    tree: treeFiles(review, shown),
    count: chunks.length,
    dot: requestDot(chunks),
  };
}

export function agentDiff(state: State): PatchFile | undefined {
  const { selected } = state.sidebar;
  if (!selected) return undefined;
  const { chunks, shown } = agentTab(state);
  const whole = findFile(patchFiles(state).files, selected.part, selected.path);
  if (!whole || !findFile(shown, selected.part, selected.path)) return undefined;
  return applyOnly([whole], rangesOf(live(chunks)))[0];
}

export function AgentTab() {
  return <ChunkTab name="the agent tab" tab={useStore(agentTab)} />;
}
