import { useShallow } from "stelisjs/react";
import type { PatchFile } from "../shared/patch-model.ts";
import { reviewDiff } from "../sidebar/review/ReviewTab.tsx";
import type { ChunkView } from "../store/chunks.ts";
import { chunkViews, currentReview, patchFiles } from "../store/selectors.ts";
import type { State } from "../store/state.ts";
import { useStore } from "../store/store.ts";
import { breakpointView } from "../guides/Guide.tsx";
import { BreakpointPane } from "./BreakpointPane.tsx";
import { ChunkPane } from "./ChunkPane.tsx";
import { DefinitionPane, openDefinition } from "./DefinitionPane.tsx";
import { DiffPane } from "./DiffPane.tsx";
import { PullRequestPane } from "./PullRequestPane.tsx";

export interface Diff {
  key: string;
  file?: PatchFile;
}

export function openChunk(state: State): ChunkView | undefined {
  return chunkViews(state).find((view) => view.chunk.chunkId === state.main.openChunkId);
}

export function currentDiff(state: State): Diff | undefined {
  const { tab, selected } = state.sidebar;
  if (tab !== "review" || !selected) {
    return undefined;
  }
  return { key: `${state.app.reviewId}:${selected.treePath}`, file: reviewDiff(state) };
}

function Body() {
  const review = useStore(currentReview);
  const { ready, error } = useStore(patchFiles);
  const open = useStore(openChunk);
  const breakpoint = useStore(useShallow(breakpointView));
  const diff = useStore(currentDiff);
  const { tab, pullRequest: pullRequestOpen } = useStore((state) => state.sidebar);
  if (!review) {
    return <p className="empty">Open a review: pick a repository with the + button.</p>;
  }
  if (!review.snapshot) {
    return (
      <p className="empty">
        {review.loadError ? "The diff did not load." : "Press reload to load the diff."}
      </p>
    );
  }
  if (error) {
    return (
      <p className="empty" role="alert">
        {error}
      </p>
    );
  }
  if (!ready) {
    return <p className="empty">Reading the patch…</p>;
  }
  if (breakpoint) {
    return (
      <BreakpointPane key={`${breakpoint.guide.guideId}:${breakpoint.index}`} view={breakpoint} />
    );
  }
  if (open) {
    return <ChunkPane view={open} />;
  }
  if (pullRequestOpen && review.pullRequest) {
    return <PullRequestPane pullRequest={review.pullRequest} />;
  }
  if (tab === "agent") {
    return <p className="empty">Pick a question in the list.</p>;
  }
  if (!diff) {
    return <p className="empty">Select a file in the tree.</p>;
  }
  return <DiffPane key={diff.key} diff={diff} />;
}

export function MainPane() {
  const definition = useStore(openDefinition);
  return (
    <main className="main">
      <Body />
      {definition && <DefinitionPane key={definition.id} definition={definition} />}
    </main>
  );
}
