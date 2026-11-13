import type { Guide, GuideRequest, RequestStatus, Review } from "../../../events/projection.ts";
import { runningPart, type Breakpoint, type Part } from "../../../events/schema.ts";
import { findFile, gutterChanges, type GutterChange } from "../shared/patch-model.ts";
import { requestDot } from "../store/chunks.ts";
import { currentReview, patchFiles } from "../store/selectors.ts";
import { sourceKey, type Source, type State } from "../store/state.ts";

export interface DebuggerView {
  reviewId?: string;
  open: boolean;
  loaded: boolean;
  guides: Guide[];
  requests: GuideRequest[];
}

function pendingRequests(review: Review | undefined) {
  return (review?.guideRequests ?? []).filter((request) => request.status !== "done");
}

export function debuggerView(state: State): DebuggerView {
  const review = currentReview(state);
  const guides = Object.values(review?.guides ?? {}).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  return {
    reviewId: review?.reviewId,
    open: state.guide.open,
    loaded: review?.snapshot !== undefined,
    guides,
    requests: pendingRequests(review),
  };
}

export function guidesDot(state: State): RequestStatus | undefined {
  const review = currentReview(state);
  return requestDot([...Object.values(review?.guides ?? {}), ...pendingRequests(review)]);
}

export function breakpointsLabel(count: number): string {
  return `${count} ${count === 1 ? "breakpoint" : "breakpoints"}`;
}

export interface BreakpointMark {
  index: number;
  line: number;
  title: string;
}
export interface BreakpointView {
  reviewId: string;
  snapshotId: string;
  part: Part;
  guide: Guide;
  index: number;
  title: string;
  body: string;
  breakpoint: Breakpoint;
  marks: BreakpointMark[];
  changes: GutterChange[];
  outdated: boolean;
  source?: Source;
}

const NO_CHANGES: GutterChange[] = [];
const marksCache = new WeakMap<Guide, Map<string, BreakpointMark[]>>();

export function breakpointMarks(guide: Guide, file: string): BreakpointMark[] {
  const files = marksCache.get(guide) ?? new Map<string, BreakpointMark[]>();
  marksCache.set(guide, files);
  const cached = files.get(file);
  if (cached) {
    return cached;
  }
  const marks = guide.steps.flatMap(({ title, breakpoint }, index) =>
    breakpoint.file === file ? [{ index, line: breakpoint.line, title }] : [],
  );
  files.set(file, marks);
  return marks;
}

export function breakpointView(state: State): BreakpointView | undefined {
  const review = currentReview(state);
  const open = state.main.breakpoint;
  if (!review || !open) {
    return undefined;
  }
  const guide = review.guides[open.guideId];
  const snapshot = review.snapshot;
  const part = runningPart(snapshot?.parts ?? []);
  const step = guide?.steps[open.index];
  if (!guide || !snapshot || !part || !step) {
    return undefined;
  }
  const { breakpoint } = step;
  const patch = findFile(patchFiles(state).files, part.part, breakpoint.file);
  return {
    reviewId: review.reviewId,
    snapshotId: snapshot.snapshotId,
    part: part.part,
    guide,
    index: open.index,
    title: step.title,
    body: step.body,
    breakpoint,
    marks: breakpointMarks(guide, breakpoint.file),
    changes: patch ? gutterChanges(patch) : NO_CHANGES,
    outdated: !!guide.outdated,
    source: state.sources[sourceKey(snapshot.snapshotId, breakpoint.file)],
  };
}
