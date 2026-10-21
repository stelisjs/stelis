import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Route,
  X,
} from "lucide-react";
import { useShallow } from "stelisjs/react";
import type { Guide } from "../../../events/projection.ts";
import type { GuideLocation } from "../../../events/schema.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { Markdown } from "../shared/Markdown.tsx";
import { currentReview } from "../store/selectors.ts";
import type { State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";

interface GuideView {
  guide: Guide;
  index: number;
  folded: boolean;
  outdated: boolean;
}

export function guideView(state: State): GuideView | undefined {
  const review = currentReview(state);
  const { activeId, steps, folded } = state.guide;
  const guide = activeId ? review?.guides[activeId] : undefined;
  if (!review || !guide) return undefined;
  const last = Math.max(0, guide.steps.length - 1);
  return {
    guide,
    index: Math.min(steps[guide.guideId] ?? 0, last),
    folded,
    outdated: !!guide.outdated,
  };
}

export function guideFocus(state: State): (GuideLocation & { shown: number }) | undefined {
  const view = guideView(state);
  const location = view?.guide.steps[view.index]?.location;
  return location && !view.outdated ? { ...location, shown: state.guide.shown } : undefined;
}

function locationLabel({ file, side, start, end }: GuideLocation): string {
  const lines = start === end ? `${start}` : `${start}–${end}`;
  return `${file}:${lines}${side === "deletions" ? " (removed)" : ""}`;
}

export function GuidePanel() {
  const view = useStore(useShallow(guideView));
  const { CloseGuide, FoldGuide, ShowGuideStep } = useCommands();
  if (!view) return null;
  const { guide, index, folded, outdated } = view;
  const { title, steps, status, reason } = guide;
  const step = steps[index];
  const writing = status === "requested" || status === "running";
  return (
    <section className={folded ? "guide folded" : "guide"} aria-label={`Guide: ${title}`}>
      <header>
        <Route size={14} aria-hidden />
        <strong className="guide-title" title={title}>
          {title}
        </strong>
        <StatusDot status={status} />
        {steps.length > 0 && (
          <span className="muted">
            {index + 1} / {steps.length}
          </span>
        )}
        {outdated && (
          <span className="badge stale" title="The code changed after this guide was written">
            outdated
          </span>
        )}
        <span className="guide-actions">
          <button
            className="icon-button"
            disabled={index === 0}
            onClick={() => ShowGuideStep({ index: index - 1 })}
            aria-label="Previous step"
            title="Previous step"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            className="icon-button"
            disabled={index >= steps.length - 1}
            onClick={() => ShowGuideStep({ index: index + 1 })}
            aria-label="Next step"
            title="Next step"
          >
            <ChevronRight size={14} />
          </button>
          <button
            className="icon-button"
            onClick={() => FoldGuide({ folded: !folded })}
            aria-label={folded ? "Unfold the guide" : "Fold the guide"}
            title={folded ? "Unfold" : "Fold"}
          >
            {folded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
          <button
            className="icon-button"
            onClick={CloseGuide}
            aria-label="Close the guide"
            title="Close"
          >
            <X size={14} />
          </button>
        </span>
      </header>
      {!folded && (
        <div className="guide-body" key={index}>
          {step ? (
            <>
              <h3>{step.title}</h3>
              {step.location && (
                <button
                  className="link guide-location"
                  onClick={() => ShowGuideStep({ index })}
                  title="Show these lines"
                >
                  <Crosshair size={12} aria-hidden />
                  <span className="file-path">{locationLabel(step.location)}</span>
                </button>
              )}
              <Markdown text={step.body} />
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
                All steps{writing && <span className="muted"> · more on the way</span>}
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
      )}
    </section>
  );
}
