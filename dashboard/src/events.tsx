// The live tail of the log, newest first, and what one event turns into when it
// is opened: the envelope as stored, and its lineage — the causation chain that
// led to it and everything else in its correlation.

import { useMemo, useState } from "react";
import type { Envelope } from "event-orchid/react";
import { lineageOf, type DashboardState } from "./fold.ts";

// Enough of a payload to tell two events of the same type apart in a row.
const PREVIEW_LIMIT = 90;

export interface EventLogProps {
  state: DashboardState;
  // A substring matched against the fields a reader would search by. Lifted so
  // the pipelines panel can link into this view.
  filter: string;
  onFilter(filter: string): void;
}

export function EventLog({ state, filter, onFilter }: EventLogProps) {
  const [opened, setOpened] = useState<string>();
  const matching = useMemo(
    () => state.events.filter((event) => matches(event, filter)),
    [state.events, filter],
  );

  return (
    <section data-testid="event-log">
      <input
        className="filter"
        data-testid="event-filter"
        placeholder="filter by type, origin, id or correlation"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      <table>
        <tbody>
          {[...matching].reverse().map((event) => (
            <Row
              key={event.id}
              event={event}
              state={state}
              opened={opened === event.id}
              onToggle={() => setOpened(opened === event.id ? undefined : event.id)}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface RowProps {
  event: Envelope;
  state: DashboardState;
  opened: boolean;
  onToggle(): void;
}

function Row({ event, state, opened, onToggle }: RowProps) {
  return (
    <>
      <tr data-testid={`event-${event.id}`} onClick={onToggle} className="event">
        <td className="count">{event.position}</td>
        <td className="type">{event.type}</td>
        <td>{event.origin}</td>
        <td>{event.timestamp.toLocaleTimeString()}</td>
        <td className="preview">{preview(event.payload)}</td>
      </tr>
      {opened && (
        <tr>
          <td colSpan={5}>
            <Details event={event} state={state} />
          </td>
        </tr>
      )}
    </>
  );
}

// The lineage walk reads the whole log twice, so it runs for the one row that is
// open and only when that log has grown.
function Details({ event, state }: { event: Envelope; state: DashboardState }) {
  const lineage = useMemo(() => lineageOf(state, event), [state.events, event]);
  return (
    <div className="lineage" data-testid={`envelope-${event.id}`}>
      <pre>{JSON.stringify(event, null, 2)}</pre>
      <h3>caused by</h3>
      <ol data-testid="causation">
        {lineage.causation.map((step) => (
          <li key={step.id} className={step.id === event.id ? "type" : undefined}>
            {step.position} {step.type} ({step.origin})
          </li>
        ))}
      </ol>
      <h3>correlated ({lineage.correlated.length})</h3>
      <ol data-testid="correlated">
        {lineage.correlated.map((step) => (
          <li key={step.id}>
            {step.position} {step.type}
          </li>
        ))}
      </ol>
    </div>
  );
}

function matches(event: Envelope, filter: string): boolean {
  if (filter === "") return true;
  const needle = filter.toLowerCase();
  return [
    event.type,
    event.origin,
    event.id,
    event.correlationId,
    event.causationId,
    event.pipelineId,
    event.taskId,
    JSON.stringify(event.payload),
  ].some((field) => field?.toLowerCase().includes(needle));
}

function preview(payload: unknown): string {
  const json = JSON.stringify(payload) ?? "";
  return json.length > PREVIEW_LIMIT ? `${json.slice(0, PREVIEW_LIMIT)}…` : json;
}
