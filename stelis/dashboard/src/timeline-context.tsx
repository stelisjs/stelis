import type { TimelineEntry } from "./timeline-data.ts";
import { EventLink, TimelineLink, type NavigateTimeline } from "./timeline-links.tsx";

export function EntryContext({
  entry,
  onNavigate,
}: {
  entry: TimelineEntry;
  onNavigate: NavigateTimeline;
}) {
  return (
    <dl className="timeline-facts">
      <dt>{entry.kind === "task" ? "Started" : "Recorded"}</dt>
      <dd>
        <time dateTime={entry.timestamp.toISOString()}>{entry.timestamp.toISOString()}</time>
      </dd>
      {entry.completedAt && (
        <>
          <dt>Completed</dt>
          <dd>
            <time dateTime={entry.completedAt.toISOString()}>
              {entry.completedAt.toISOString()}
            </time>
          </dd>
        </>
      )}
      {entry.kind === "task" && (
        <>
          <dt>Last activity</dt>
          <dd>
            <time dateTime={entry.lastAt.toISOString()}>{entry.lastAt.toISOString()}</time>
          </dd>
        </>
      )}
      {entry.workflowName && (
        <>
          <dt>Workflow</dt>
          <dd>{entry.workflowName}</dd>
        </>
      )}
      {entry.source && entry.source.label !== `Workflow ${entry.workflowName}` && (
        <>
          <dt>Source</dt>
          <dd>
            {entry.source.runId ? (
              <TimelineLink id={`task-${entry.source.runId}`} onNavigate={onNavigate}>
                {entry.source.label}
              </TimelineLink>
            ) : (
              entry.source.label
            )}
          </dd>
        </>
      )}
      {entry.trigger ? (
        <>
          <dt>Triggered by</dt>
          <dd>
            <EventLink event={entry.trigger} onNavigate={onNavigate} />
          </dd>
        </>
      ) : (
        (entry.kind === "task" || entry.triggerId) && (
          <>
            <dt>Triggered by</dt>
            <dd>
              {entry.triggerId ? (
                <>
                  Event <code>{entry.triggerId}</code> is not in the loaded history.
                </>
              ) : (
                "No triggering event recorded."
              )}
            </dd>
          </>
        )
      )}
    </dl>
  );
}
