import { useMemo, useState } from "react";
import { plainText, type Envelope } from "stelisjs/react";
import type { DashboardState } from "./fold.ts";
import { causationOf } from "./fold.ts";
import { JsonView } from "./json-view.tsx";
import { useTimelineOutput } from "./timeline-output.ts";
import { compareIds, entrySummary, relatedEntries, type TimelineEntry } from "./timeline-data.ts";
import { EventLink, TimelineLink, type NavigateTimeline } from "./timeline-links.tsx";

export function EntryDetails({
  entry,
  entries,
  entriesById,
  state,
  onNavigate,
}: {
  entry: TimelineEntry;
  entries: readonly TimelineEntry[];
  entriesById: ReadonlyMap<string, TimelineEntry>;
  state: DashboardState;
  onNavigate: NavigateTimeline;
}) {
  const run =
    entry.kind === "run" || !entry.runId ? undefined : entriesById.get(`run-${entry.runId}`);
  return (
    <div className="timeline-entry-details">
      {entry.event ? (
        <EventDetails event={entry.event} state={state} onNavigate={onNavigate} />
      ) : (
        <>
          {entry.run && (
            <>
              <section className="timeline-detail-section">
                <h3>Input</h3>
                <JsonView value={entry.run.input} />
              </section>
              {entry.run.data !== undefined && (
                <section className="timeline-detail-section">
                  <h3>Outcome</h3>
                  <JsonView value={entry.run.data} />
                </section>
              )}
            </>
          )}
          <RunLog key={entry.runId} runId={entry.runId!} />
          <RunEvents events={entry.events} onNavigate={onNavigate} />
        </>
      )}
      {run && (
        <section className="timeline-detail-section">
          <h3>Run and log</h3>
          <TimelineLink id={run.id} onNavigate={onNavigate}>
            {entrySummary(run)}
          </TimelineLink>
        </section>
      )}
      <RelatedLinks entry={entry} entries={entries} onNavigate={onNavigate} />
      <RecordedData entry={entry} />
    </div>
  );
}

function RecordedData({ entry }: { entry: TimelineEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="timeline-detail-section timeline-recorded-data"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>All recorded data</summary>
      {open && (
        <JsonView
          value={entry.event ?? entry.run ?? { runId: entry.runId }}
          testId={entry.event ? `timeline-envelope-${entry.event.id}` : undefined}
        />
      )}
    </details>
  );
}

function EventDetails({
  event,
  state,
  onNavigate,
}: {
  event: Envelope;
  state: DashboardState;
  onNavigate: NavigateTimeline;
}) {
  return (
    <div className="timeline-event-details">
      <section className="timeline-detail-section">
        <h3>Payload</h3>
        <JsonView value={event.payload} testId={`timeline-payload-${event.id}`} />
      </section>
      {event.causationId && <EarlierEvents event={event} state={state} onNavigate={onNavigate} />}
    </div>
  );
}

function EarlierEvents({
  event,
  state,
  onNavigate,
}: {
  event: Envelope;
  state: DashboardState;
  onNavigate: NavigateTimeline;
}) {
  const [open, setOpen] = useState(false);
  const earlier = useMemo(
    () => (open ? causationOf(state, event).filter((cause) => cause.id !== event.id) : []),
    [event, open, state],
  );
  return (
    <details
      className="timeline-event-links timeline-detail-section"
      open={open}
      onToggle={(toggle) => setOpen(toggle.currentTarget.open)}
    >
      <summary>Earlier events that caused this</summary>
      {open && (
        <ul>
          {earlier.map((cause) => (
            <li key={cause.id}>
              <EventLink event={cause} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      )}
      {open && earlier.length === 0 && <p>Earlier events are not in the loaded history.</p>}
    </details>
  );
}

function RunEvents({
  events,
  onNavigate,
}: {
  events: readonly Envelope[];
  onNavigate: NavigateTimeline;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="timeline-event-links timeline-detail-section"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Events in this run · {events.length}</summary>
      {open && (
        <>
          <ul>
            {events.map((event) => (
              <li key={event.id}>
                <EventLink event={event} onNavigate={onNavigate} />{" "}
                <time dateTime={event.timestamp.toISOString()}>
                  {event.timestamp.toISOString()}
                </time>
              </li>
            ))}
          </ul>
          {events.length === 0 && <p>No events for this run are in the loaded history.</p>}
        </>
      )}
    </details>
  );
}

function RunLog({ runId }: { runId: string }) {
  const [open, setOpen] = useState(true);
  return (
    <details
      className="timeline-run-output timeline-detail-section"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Recorded log</summary>
      {open && <RunOutput runId={runId} />}
    </details>
  );
}

// The output remains one continuous log. Only pagination requests are buttons;
// each disclosure opens within the section that owns its contents.
function RunOutput({ runId }: { runId: string }) {
  const output = useTimelineOutput(`/api/logs/entries?run=${encodeURIComponent(runId)}`);
  const chunks = useMemo(
    () => [...output.entries].sort((a, b) => compareIds(a.id, b.id)),
    [output.entries],
  );
  const text = useMemo(() => plainText(chunks.map((chunk) => chunk.chunk).join("")), [chunks]);
  return (
    <section aria-label={`Recorded log for ${runId}`}>
      <p className="timeline-note">Output timestamps record database writes after buffering.</p>
      <>
        {output.error && <p role="alert">Log refresh failed: {output.error}</p>}
        {!output.available && <p>Recorded output is unavailable on this server.</p>}
        {output.hasMore && (
          <button disabled={output.loading} onClick={output.loadOlder}>
            {output.loading ? "Loading…" : "Load earlier log"}
          </button>
        )}
        {chunks.length > 0 && (
          <p className="timeline-note">
            Recorded {chunks[0].recordedAt} to {chunks.at(-1)!.recordedAt}
            {output.hasMore ? " · Earlier output is available above." : ""}
          </p>
        )}
        <pre className="log" data-testid={`timeline-log-${runId}`}>
          {text || (output.loading ? "Loading recorded log…" : "No output recorded yet.")}
        </pre>
      </>
    </section>
  );
}

function RelatedLinks({
  entry,
  entries,
  onNavigate,
}: {
  entry: TimelineEntry;
  entries: readonly TimelineEntry[];
  onNavigate: NavigateTimeline;
}) {
  const [open, setOpen] = useState(false);
  const related = useMemo(
    () => (open ? relatedEntries(entries, entry) : []),
    [entries, entry, open],
  );
  return (
    <details
      className="timeline-related-links timeline-detail-section"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Related events and runs</summary>
      {open && (
        <>
          <ul>
            {related.map((item) => (
              <li key={item.id}>
                <TimelineLink id={item.id} onNavigate={onNavigate}>
                  {entrySummary(item)}
                </TimelineLink>{" "}
                <time dateTime={item.timestamp.toISOString()}>{item.timestamp.toISOString()}</time>
              </li>
            ))}
          </ul>
          {related.length === 0 && (
            <p>No other related events or runs are in the loaded history.</p>
          )}
        </>
      )}
    </details>
  );
}
