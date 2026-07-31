// A UI is a participant like any other: it folds the log with a pure reducer and
// emits events back. Nothing here is privileged — the answer form below completes
// an ask with the same `succeed` the dashboard uses, and the diff links point at
// the same `/changes` the server serves to anyone.
import { useState } from "react";
import { useOrchid, useOrchidClient, useProjection } from "event-orchid/react";
import type { TaskState } from "event-orchid/react";
import {
  changedFiles,
  emptyIssues,
  foldIssues,
  openAsks,
  workOn,
  type Ask,
  type Issue,
  type IssuesState,
} from "./fold.ts";

export function App() {
  const { state, catchingUp } = useProjection(foldIssues, emptyIssues);

  return (
    <main>
      <h1>issues</h1>
      {catchingUp ? <p>Catching up…</p> : null}
      {!catchingUp && state.issues.length === 0 ? (
        <p>Nothing labeled “orchid” has been picked up yet.</p>
      ) : null}
      {state.issues.map((issue) => (
        <IssueCard key={issue.id} issue={issue} state={state} />
      ))}
    </main>
  );
}

function IssueCard({ issue, state }: { issue: Issue; state: IssuesState }) {
  const outcome = state.outcomes.get(issue.id);
  const asks = openAsks(state, issue.id);

  return (
    <article>
      <h2>
        {issue.owner}/{issue.repo} #{issue.number} — {issue.title}
      </h2>
      <p>{outcome === undefined ? "in progress" : describe(outcome.type, outcome.payload)}</p>

      <ul>
        {workOn(state, issue.id).map((task) => (
          <Work key={task.taskId} task={task} state={state} />
        ))}
      </ul>

      {asks.map((ask) => (
        <AskForm key={ask.taskId} ask={ask} />
      ))}
    </article>
  );
}

function Work({ task, state }: { task: TaskState; state: IssuesState }) {
  const client = useOrchidClient();
  const files = changedFiles(state, task.taskId);

  return (
    <li>
      {task.taskType} — {task.status}
      {task.status === "pending" ? <code> orchid claude {task.taskId}</code> : null}
      {files.length > 0 ? (
        <ul>
          {files.map((file) => (
            <li key={file.path}>
              {file.path}{" "}
              {/* The events carry refs, never contents: the server serves both
                  versions under `/changes`, so a link is all a UI needs. */}
              {file.before !== undefined ? (
                <a href={`${client.url}${file.before}`}>before</a>
              ) : null}{" "}
              {file.after !== undefined ? (
                <a href={`${client.url}${file.after}`}>after</a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

// One ask is one form: every question a session posed in a single `orchid ask`
// call lands here together, and submitting completes the ask, which is what
// releases the session waiting on it.
function AskForm({ ask }: { ask: Ask }) {
  const { succeed } = useOrchid();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    try {
      await succeed(ask.taskId, { answers });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      {Object.entries(ask.questions).map(([key, question]) => (
        <label key={key}>
          <span>{question}</span>
          <input
            name={key}
            value={answers[key] ?? ""}
            required
            onChange={(event) =>
              setAnswers((previous) => ({ ...previous, [key]: event.target.value }))
            }
          />
        </label>
      ))}
      <button type="submit">answer</button>
      {error !== undefined ? <p>{error}</p> : null}
    </form>
  );
}

function describe(type: string, payload: unknown): string {
  const failedOn = (payload as { failedOn?: string }).failedOn;
  return type === "ReadyForReview" ? "ready for review" : `failed on ${failedOn ?? type}`;
}
