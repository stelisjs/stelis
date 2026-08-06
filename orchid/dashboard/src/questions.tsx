// The questions waiting on a human. Every question an agent asked in one call
// arrives as one ask, so it is rendered as one form with a field per key, and
// submitting it completes the ask — answering is completing a task.
//
// The background to a question is derived, never carried on the ask: the same
// projection already holds the parent task's input, what it has done so far, and
// every earlier question and answer. All of it is shown beside the form so the
// asker does not have to restate it.

import { useState } from "react";
import { useOrchid } from "event-orchid/react";
import { asksFor, type Ask, type DashboardState } from "./fold.ts";
import { reason, useTaskPrompt } from "./api.ts";

export function Questions({ state, asks }: { state: DashboardState; asks: readonly Ask[] }) {
  if (asks.length === 0) {
    return (
      <section data-testid="questions">
        <p>Nothing is waiting on an answer.</p>
      </section>
    );
  }
  return (
    <section data-testid="questions">
      {asks.map((ask) => (
        <AskForm key={ask.task.taskId} ask={ask} state={state} />
      ))}
    </section>
  );
}

function AskForm({ ask, state }: { ask: Ask; state: DashboardState }) {
  const { succeed } = useOrchid();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);

  const keys = Object.keys(ask.questions);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSending(true);
    setError(undefined);
    try {
      await succeed(ask.task.taskId, { answers });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <article className="card ask" data-testid={`ask-${ask.task.taskId}`}>
      <header>
        <span className="type">question</span>
        <code className="id">{ask.task.taskId}</code>
      </header>

      <form onSubmit={(event) => void submit(event)} data-testid="ask-form">
        {keys.map((key) => (
          <label key={key} className="question">
            <span>{ask.questions[key]}</span>
            <input
              name={key}
              data-testid={`answer-${key}`}
              value={answers[key] ?? ""}
              required
              onChange={(event) =>
                setAnswers((previous) => ({ ...previous, [key]: event.target.value }))
              }
            />
          </label>
        ))}
        <button type="submit" data-testid="submit-answers" disabled={sending}>
          {sending ? "answering…" : "answer"}
        </button>
        {error !== undefined && (
          <p className="flag orphaned" data-testid="ask-error">
            {error}
          </p>
        )}
      </form>

      <Background ask={ask} state={state} />
    </article>
  );
}

// The one part of the background the projection cannot derive.
function ParentPrompt({ taskId }: { taskId: string }) {
  const { prompt, error } = useTaskPrompt(taskId);
  return <pre data-testid="ask-parent-prompt">{prompt ?? error ?? "loading…"}</pre>;
}

// Everything the projection already knows about the task that asked.
function Background({ ask, state }: { ask: Ask; state: DashboardState }) {
  const parent = state.tasks.get(ask.parentTaskId);
  const earlier = asksFor(state, ask.parentTaskId).filter(
    (other) => other.task.taskId !== ask.task.taskId && other.answers !== undefined,
  );
  const checkpoints = state.checkpoints.get(ask.parentTaskId) ?? [];

  if (parent === undefined) {
    return <p className="flag orphaned">The task that asked this is not in the log.</p>;
  }

  return (
    <section className="background" data-testid="ask-background">
      <p>
        asked by <span className="type">{parent.taskType}</span>{" "}
        <code className="id">{parent.taskId}</code> ({parent.status})
      </p>

      <details className="copyable">
        <summary>the task's input</summary>
        <pre>{JSON.stringify(parent.input, null, 2)}</pre>
      </details>

      <details className="copyable">
        <summary>the prompt it is working from</summary>
        <ParentPrompt taskId={parent.taskId} />
      </details>

      {earlier.length > 0 && (
        <details className="copyable" data-testid="earlier-answers">
          <summary>already answered ({earlier.length})</summary>
          {earlier.map((other) => (
            <dl key={other.task.taskId}>
              {Object.entries(other.questions).map(([key, question]) => (
                <div key={key}>
                  <dt>{question}</dt>
                  <dd>{other.answers?.[key] ?? "—"}</dd>
                </div>
              ))}
            </dl>
          ))}
        </details>
      )}

      {checkpoints.length > 0 && (
        <details className="copyable" data-testid="ask-checkpoints">
          <summary>code it has touched ({checkpoints.length} checkpoints)</summary>
          <ul>
            {checkpoints.map((checkpoint) => (
              <li key={checkpoint.id}>
                {checkpoint.payload.phase}:{" "}
                {checkpoint.payload.files.map((file) => file.path).join(", ") || "no files"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
