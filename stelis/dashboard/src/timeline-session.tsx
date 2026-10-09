import { useState } from "react";
import { isTerminal, SessionTerminal, type RunState } from "stelisjs/react";
import type { SessionHealth } from "./api.ts";
import { ReopenButton } from "./session-reopen.tsx";

export function TimelineSession({ session, run }: { session?: SessionHealth; run?: RunState }) {
  const [attached, setAttached] = useState(false);
  const runId = run?.runId ?? session?.runId;
  const running = session?.status === "running";
  const recordedReopen = typeof run?.input["reopen"] === "string";
  const reopenable =
    !running &&
    (session?.reopenable === true || recordedReopen) &&
    run !== undefined &&
    isTerminal(run.status);
  if (runId === undefined || (!running && !reopenable && !attached)) return null;

  return (
    <section className="timeline-detail-section session-terminal" aria-label="Session">
      <h3>Session</h3>
      {running && !attached && <button onClick={() => setAttached(true)}>Reattach session</button>}
      {reopenable && (
        <ReopenButton runId={runId} label="Reattach session" onReopened={() => setAttached(true)} />
      )}
      {attached && (
        <>
          <button onClick={() => setAttached(false)}>Hide terminal</button>
          <SessionTerminal
            key={session?.status ?? "opening"}
            runId={runId}
            running={running || session === undefined}
          />
        </>
      )}
    </section>
  );
}
