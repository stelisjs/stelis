import { useRef, useState } from "react";
import { useShallow } from "stelisjs/react";
import type { Guide, GuideRequest, RequestStatus, Review } from "../../../events/projection.ts";
import type { GuideKind } from "../../../events/schema.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { TimeAgo } from "../shared/TimeAgo.tsx";
import { Resizer } from "../sidebar/Resizer.tsx";
import { requestDot } from "../store/chunks.ts";
import { currentReview } from "../store/selectors.ts";
import { GUIDES_WIDTH, type State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";
import { GuidePane, guideView, KindIcon, stepsLabel } from "./Guide.tsx";

const KINDS: Record<
  GuideKind,
  { label: string; placeholder: string; submit: string; unnamed: string }
> = {
  tour: {
    label: "Tour",
    placeholder: "Optional instructions, such as: one guide per use case",
    submit: "Ask for a guide",
    unnamed: "A guide to the change",
  },
  debug: {
    label: "Debugger",
    placeholder:
      "Optional: the use case to step through, such as: a user signs in with an expired token",
    submit: "Ask for a debugging session",
    unnamed: "A debugging session",
  },
};

interface GuidesData {
  reviewId?: string;
  loaded: boolean;
  guides: Guide[];
  requests: GuideRequest[];
}

export function guidesSidebar(state: State): GuidesData {
  const review = currentReview(state);
  const snapshotId = review?.snapshot?.snapshotId;
  const guides = Object.values(review?.guides ?? {}).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  return {
    reviewId: review?.reviewId,
    loaded: snapshotId !== undefined,
    guides,
    requests: pendingRequests(review),
  };
}

function pendingRequests(review: Review | undefined) {
  return (review?.guideRequests ?? []).filter((request) => request.status !== "done");
}

export function guidesDot(state: State): RequestStatus | undefined {
  const review = currentReview(state);
  return requestDot([...Object.values(review?.guides ?? {}), ...pendingRequests(review)]);
}

function AskForm({ reviewId }: { reviewId: string }) {
  const { asking, askError, asked } = useStore((state) => state.guide);
  const { AskForGuide } = useCommands();
  const [kind, setKind] = useState<GuideKind>("tour");
  const text = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      key={asked}
      className="guide-ask"
      aria-label="Ask for a guide"
      onSubmit={(event) => {
        event.preventDefault();
        AskForGuide({ reviewId, kind, instructions: text.current?.value });
      }}
    >
      <div className="presets" role="radiogroup" aria-label="Kind of guide">
        {(Object.keys(KINDS) as GuideKind[]).map((candidate) => (
          <label key={candidate}>
            <input
              type="radio"
              name="kind"
              value={candidate}
              checked={candidate === kind}
              onChange={() => setKind(candidate)}
            />
            {KINDS[candidate].label}
          </label>
        ))}
      </div>
      <textarea
        ref={text}
        rows={3}
        placeholder={KINDS[kind].placeholder}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
            event.currentTarget.form?.requestSubmit();
        }}
      />
      <button type="submit" className="primary" disabled={asking}>
        {KINDS[kind].submit}
      </button>
      {askError && (
        <span className="form-error" role="alert">
          {askError}
        </span>
      )}
    </form>
  );
}

function GuideList() {
  const { reviewId, loaded, guides, requests } = useStore(guidesSidebar);
  const { ChooseGuide } = useCommands();
  return (
    <div className="guides-list">
      <header className="guides-header">Guides</header>
      {reviewId && loaded ? (
        <AskForm reviewId={reviewId} />
      ) : (
        <p className="empty">Load a diff to ask for guides.</p>
      )}
      <ul className="guide-list">
        {requests.map((request) => (
          <li key={request.requestId} className="guide-request">
            <StatusDot status={request.status} />
            <KindIcon kind={request.kind} />
            <span className="guide-text">
              <span className="guide-name">
                {request.instructions ?? KINDS[request.kind].unnamed}
              </span>
              {request.status === "failed" ? (
                <span className="request-failed">{request.reason}</span>
              ) : (
                <span className="muted">
                  Asked <TimeAgo at={request.requestedAt} />
                </span>
              )}
            </span>
          </li>
        ))}
        {guides.map((guide) => (
          <li key={guide.guideId}>
            <button
              className="guide-item"
              onClick={() => ChooseGuide({ guideId: guide.guideId })}
              title={guide.reason ?? guide.title}
            >
              <StatusDot status={guide.status} />
              <KindIcon kind={guide.kind} />
              <span className="guide-text">
                <span className="guide-name">{guide.title}</span>
                <span className="muted">{stepsLabel(guide.kind, guide.steps.length)}</span>
              </span>
              {guide.outdated && <span className="badge stale">outdated</span>}
            </button>
          </li>
        ))}
      </ul>
      {reviewId && !guides.length && !requests.length && <p className="empty">No guides yet.</p>}
    </div>
  );
}

export function GuidesSidebar() {
  const width = useStore((state) => state.guide.width);
  const view = useStore(useShallow(guideView));
  const { ResizeGuides } = useCommands();
  return (
    <aside className="guides-sidebar" aria-label="Guides" style={{ width }}>
      <Resizer
        className="sidebar-resizer"
        label="Resize guides"
        axis="x"
        size={width}
        bounds={GUIDES_WIDTH}
        onResize={(next) => ResizeGuides({ width: next })}
      />
      {view ? <GuidePane view={view} /> : <GuideList />}
    </aside>
  );
}
