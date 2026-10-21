import { useRef } from "react";
import type { Guide, GuideRequest, RequestStatus } from "../../../events/projection.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { TimeAgo } from "../shared/TimeAgo.tsx";
import { currentReview } from "../store/selectors.ts";
import type { State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";

export interface GuidesData {
  reviewId?: string;
  loaded: boolean;
  guides: { guide: Guide; active: boolean }[];
  requests: GuideRequest[];
  dot?: RequestStatus;
}

export function guidesSidebar(state: State): GuidesData {
  const review = currentReview(state);
  const snapshotId = review?.snapshot?.snapshotId;
  const guides = Object.values(review?.guides ?? {})
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((guide) => ({
      guide,
      active: guide.guideId === state.guide.activeId,
    }));
  const requests = (review?.guideRequests ?? []).filter((request) => request.status !== "done");
  const statuses = new Set([
    ...guides.map(({ guide }) => guide.status),
    ...requests.map((request) => request.status),
  ]);
  const dot: RequestStatus | undefined =
    statuses.has("requested") || statuses.has("running")
      ? "running"
      : statuses.has("failed")
        ? "failed"
        : statuses.has("done")
          ? "done"
          : undefined;
  return { reviewId: review?.reviewId, loaded: snapshotId !== undefined, guides, requests, dot };
}

function AskForm({ reviewId }: { reviewId: string }) {
  const { asking, askError, asked } = useStore((state) => state.guide);
  const { AskForGuide } = useCommands();
  const text = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      key={asked}
      className="guide-ask"
      aria-label="Ask for a guide"
      onSubmit={(event) => {
        event.preventDefault();
        AskForGuide({ reviewId, instructions: text.current?.value });
      }}
    >
      <textarea
        ref={text}
        rows={3}
        placeholder="Optional instructions, such as: one guide per use case"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
            event.currentTarget.form?.requestSubmit();
        }}
      />
      <button type="submit" className="primary" disabled={asking}>
        Ask for a guide
      </button>
      {askError && (
        <span className="form-error" role="alert">
          {askError}
        </span>
      )}
    </form>
  );
}

export function GuidesSidebar() {
  const { reviewId, loaded, guides, requests } = useStore(guidesSidebar);
  const { ChooseGuide, CloseGuide } = useCommands();
  return (
    <aside className="guides-sidebar" aria-label="Guides">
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
            <span className="guide-text">
              <span className="guide-name">{request.instructions ?? "A guide to the change"}</span>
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
        {guides.map(({ guide, active }) => (
          <li key={guide.guideId}>
            <button
              className="guide-item"
              aria-pressed={active}
              onClick={() => (active ? CloseGuide() : ChooseGuide({ guideId: guide.guideId }))}
              title={guide.reason ?? guide.title}
            >
              <StatusDot status={guide.status} />
              <span className="guide-text">
                <span className="guide-name">{guide.title}</span>
                <span className="muted">
                  {guide.steps.length} {guide.steps.length === 1 ? "step" : "steps"}
                </span>
              </span>
              {guide.outdated && <span className="badge stale">outdated</span>}
            </button>
          </li>
        ))}
      </ul>
      {reviewId && !guides.length && !requests.length && <p className="empty">No guides yet.</p>}
    </aside>
  );
}
