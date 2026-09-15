import { useState } from "react";
import { isTerminal, SessionTerminal, type TaskState } from "stelisjs/react";
import type { SessionHealth } from "./api.ts";
import { ReopenButton } from "./session-reopen.tsx";

export function TimelineSession({ session, task }: { session?: SessionHealth; task?: TaskState }) {
  const [attached, setAttached] = useState(false);
  const taskId = task?.taskId ?? session?.taskId;
  const running = session?.status === "running";
  const recordedReopen = typeof task?.input["reopen"] === "string";
  const reopenable =
    !running &&
    (session?.reopenable === true || recordedReopen) &&
    task !== undefined &&
    isTerminal(task.status);
  if (taskId === undefined || (!running && !reopenable && !attached)) return null;

  return (
    <section className="timeline-detail-section session-terminal" aria-label="Session">
      <h3>Session</h3>
      {running && !attached && <button onClick={() => setAttached(true)}>Reattach session</button>}
      {reopenable && (
        <ReopenButton
          taskId={taskId}
          label="Reattach session"
          onReopened={() => setAttached(true)}
        />
      )}
      {attached && (
        <>
          <button onClick={() => setAttached(false)}>Hide terminal</button>
          <SessionTerminal
            key={session?.status ?? "opening"}
            taskId={taskId}
            running={running || session === undefined}
          />
        </>
      )}
    </section>
  );
}
