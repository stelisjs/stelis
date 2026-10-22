import { ArrowLeft, Bug, ChevronLeft, ChevronRight, CirclePause, Crosshair } from "lucide-react";
import type { Guide, GuideStep } from "../../../events/projection.ts";
import {
  runningPart,
  type Breakpoint,
  type GuideKind,
  type GuideLocation,
  type Part,
} from "../../../events/schema.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { Markdown } from "../shared/Markdown.tsx";
import { currentReview } from "../store/selectors.ts";
import { sourceKey, type Source, type State } from "../store/state.ts";
import { useCommands } from "../store/store.ts";

export interface GuideView {
  guide: Guide;
  index: number;
  outdated: boolean;
}

export function guideView(state: State): GuideView | undefined {
  const review = currentReview(state);
  const { activeId, steps } = state.guide;
  const guide = activeId ? review?.guides[activeId] : undefined;
  if (!review || !guide) return undefined;
  const last = Math.max(0, guide.steps.length - 1);
  return {
    guide,
    index: Math.min(steps[guide.guideId] ?? 0, last),
    outdated: !!guide.outdated,
  };
}

export function guideFocus(state: State): (GuideLocation & { shown: number }) | undefined {
  const view = guideView(state);
  const location = view?.guide.steps[view.index]?.location;
  return location && !view.outdated ? { ...location, shown: state.guide.shown } : undefined;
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
  breakpoint: Breakpoint;
  marks: BreakpointMark[];
  outdated: boolean;
  source?: Source;
}

export function breakpointMarks(guide: Guide, file: string): BreakpointMark[] {
  return guide.steps.flatMap(({ title, breakpoint }, index) =>
    breakpoint?.file === file ? [{ index, line: breakpoint.line, title }] : [],
  );
}

export function breakpointView(state: State): BreakpointView | undefined {
  const review = currentReview(state);
  const open = state.main.breakpoint;
  if (!review || !open) return undefined;
  const guide = review.guides[open.guideId];
  const snapshot = review.snapshot;
  const part = runningPart(snapshot?.parts ?? []);
  const step = guide?.steps[open.index];
  if (!guide || !snapshot || !part || !step?.breakpoint) return undefined;
  const { breakpoint } = step;
  return {
    reviewId: review.reviewId,
    snapshotId: snapshot.snapshotId,
    part: part.part,
    guide,
    index: open.index,
    title: step.title,
    breakpoint,
    marks: breakpointMarks(guide, breakpoint.file),
    outdated: !!guide.outdated,
    source: state.sources[sourceKey(snapshot.snapshotId, breakpoint.file)],
  };
}

function locationLabel({ file, side, start, end }: GuideLocation): string {
  const lines = start === end ? `${start}` : `${start}–${end}`;
  return `${file}:${lines}${side === "deletions" ? " (removed)" : ""}`;
}

const STEP: Record<GuideKind, { one: string; many: string }> = {
  tour: { one: "step", many: "steps" },
  debug: { one: "breakpoint", many: "breakpoints" },
};

export function stepsLabel(kind: GuideKind, count: number): string {
  return `${count} ${count === 1 ? STEP[kind].one : STEP[kind].many}`;
}

export function KindIcon({ kind }: { kind: GuideKind }) {
  if (kind !== "debug") return null;
  return <Bug size={13} aria-label="Debugging session" className="guide-kind" />;
}

function StepPlace({ step, show }: { step: GuideStep; show: () => void }) {
  const { location, breakpoint } = step;
  if (!location && !breakpoint) return null;
  return (
    <button
      className="link guide-location"
      onClick={show}
      title={breakpoint ? "Open the file at this breakpoint" : "Show these lines"}
    >
      {breakpoint ? <CirclePause size={12} aria-hidden /> : <Crosshair size={12} aria-hidden />}
      <span className="file-path">
        {breakpoint ? `${breakpoint.file}:${breakpoint.line}` : locationLabel(location!)}
      </span>
    </button>
  );
}

export function GuidePane({ view }: { view: GuideView }) {
  const { CloseGuide, ShowGuideStep } = useCommands();
  const { guide, index, outdated } = view;
  const { kind, title, scenario, steps, status, reason } = guide;
  const step = steps[index];
  const writing = status === "requested" || status === "running";
  const last = index >= steps.length - 1;
  const { one } = STEP[kind];
  return (
    <section className="guide" aria-label={`Guide: ${title}`}>
      <header className="guides-header">
        <button
          className="icon-button"
          onClick={CloseGuide}
          aria-label="Back to the guides"
          title="Back to the guides"
        >
          <ArrowLeft size={14} />
        </button>
        <KindIcon kind={kind} />
        <strong className="guide-title" title={title}>
          {title}
        </strong>
        <StatusDot status={status} />
        {outdated && (
          <span className="badge stale" title="The code changed after this guide was written">
            outdated
          </span>
        )}
      </header>
      <nav className="guide-nav" aria-label={STEP[kind].many}>
        <button
          className="icon-button"
          disabled={index === 0}
          onClick={() => ShowGuideStep({ index: index - 1 })}
          aria-label={`Previous ${one}`}
          title={`Previous ${one}`}
        >
          <ChevronLeft size={14} />
        </button>
        <span className="muted">
          {steps.length ? `${index + 1} / ${steps.length}` : `No ${STEP[kind].many} yet`}
        </span>
        <button
          className="icon-button"
          disabled={last}
          onClick={() => ShowGuideStep({ index: index + 1 })}
          aria-label={`Next ${one}`}
          title={`Next ${one}`}
        >
          <ChevronRight size={14} />
        </button>
      </nav>
      <div className="guide-body" key={index}>
        {scenario && (
          <details className="guide-scenario" open={index === 0}>
            <summary>Scenario</summary>
            <Markdown text={scenario} />
          </details>
        )}
        {step ? (
          <>
            <h3>{step.title}</h3>
            <StepPlace step={step} show={() => ShowGuideStep({ index })} />
            <Markdown text={step.body} />
            {kind === "debug" && last && status === "done" && (
              <p className="muted guide-end">The run ends here.</p>
            )}
          </>
        ) : (
          status !== "failed" && <p className="muted">Reading the change…</p>
        )}
        {status === "failed" && (
          <p className="request-failed" role="alert">
            {steps.length ? "The guide stopped early: " : "No guide was written: "}
            {reason}
          </p>
        )}
        {steps.length > 1 && (
          <details className="guide-steps">
            <summary>
              All {STEP[kind].many}
              {writing && <span className="muted"> · more on the way</span>}
            </summary>
            <ol>
              {steps.map((candidate, position) => (
                <li key={position}>
                  <button
                    aria-current={position === index}
                    onClick={() => ShowGuideStep({ index: position })}
                  >
                    {candidate.title}
                  </button>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </section>
  );
}
