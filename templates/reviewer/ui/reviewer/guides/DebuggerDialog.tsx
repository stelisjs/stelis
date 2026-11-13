import { useEffect, useRef } from "react";
import { Bug, X } from "lucide-react";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { TimeAgo } from "../shared/TimeAgo.tsx";
import { useCommands, useStore } from "../store/store.ts";
import { breakpointsLabel, debuggerView } from "./Guide.tsx";

const UNNAMED = "A debugging session";

function AskForm({ reviewId }: { reviewId: string }) {
  const { asking, askError, asked } = useStore((state) => state.guide);
  const { AskForGuide } = useCommands();
  const text = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      key={asked}
      className="guide-ask"
      aria-label="Ask for a debugging session"
      onSubmit={(event) => {
        event.preventDefault();
        AskForGuide({ reviewId, instructions: text.current?.value });
      }}
    >
      <textarea
        ref={text}
        rows={3}
        placeholder="Optional: the use case to step through, such as: a user signs in with an expired token"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <button type="submit" className="primary" disabled={asking}>
        Ask for a debugging session
      </button>
      {askError && (
        <span className="form-error" role="alert">
          {askError}
        </span>
      )}
    </form>
  );
}

function Sessions() {
  const { reviewId, loaded, guides, requests } = useStore(debuggerView);
  const { ChooseGuide, CloseDebugger } = useCommands();
  return (
    <div className="debugger">
      <header className="guides-header">
        <Bug size={14} aria-hidden />
        Debugger
        <button className="icon-button" onClick={CloseDebugger} aria-label="Close" title="Close">
          <X size={14} />
        </button>
      </header>
      {reviewId && loaded ? (
        <AskForm reviewId={reviewId} />
      ) : (
        <p className="empty">Load a diff to ask for a debugging session.</p>
      )}
      <ul className="guide-list">
        {requests.map((request) => (
          <li key={request.requestId} className="guide-request">
            <StatusDot status={request.status} />
            <span className="guide-text">
              <span className="guide-name">{request.instructions ?? UNNAMED}</span>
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
              <span className="guide-text">
                <span className="guide-name">{guide.title}</span>
                <span className="muted">{breakpointsLabel(guide.steps.length)}</span>
              </span>
              {guide.outdated && <span className="badge stale">outdated</span>}
            </button>
          </li>
        ))}
      </ul>
      {reviewId && !guides.length && !requests.length && (
        <p className="empty">No debugging sessions yet.</p>
      )}
    </div>
  );
}

export function DebuggerDialog() {
  const open = useStore((state) => state.guide.open);
  const { CloseDebugger } = useCommands();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className="debugger-dialog"
      aria-label="Debugger"
      onClose={() => open && CloseDebugger()}
      onClick={(event) => event.target === event.currentTarget && CloseDebugger()}
    >
      {open && <Sessions />}
    </dialog>
  );
}
