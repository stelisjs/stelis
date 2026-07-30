// The task board: one column per status, and a card per task carrying what
// someone would need to pick the work up — the prompt an agent is given, the
// command that starts it, and, once it is done, what it reported.

import { commandHint, taskPrompt, type TaskState, type TaskStatus } from "event-orchid/react";
import type { OrphanedOutcome } from "./api.ts";
import { boardTasks, type CheckpointEvent, type DashboardState } from "./fold.ts";
import { FileDiff } from "./diff.tsx";

const COLUMNS: TaskStatus[] = ["pending", "running", "succeeded", "failed"];

export interface BoardProps {
  state: DashboardState;
  // Tasks with a question open against them: derived from the asks, not from a
  // status of their own.
  awaiting: ReadonlySet<string>;
  orphaned: ReadonlyMap<string, OrphanedOutcome>;
}

export function Board({ state, awaiting, orphaned }: BoardProps) {
  const tasks = boardTasks(state);
  return (
    <section className="columns" data-testid="board">
      {COLUMNS.map((status) => {
        const column = tasks.filter((task) => task.status === status);
        return (
          <div key={status} className="column" data-testid={`column-${status}`}>
            <h2>
              {status} <span className="count">{column.length}</span>
            </h2>
            {column.map((task) => (
              <TaskCard
                key={task.taskId}
                task={task}
                waiting={awaiting.has(task.taskId)}
                orphaned={orphaned.get(task.taskId)}
                checkpoints={state.checkpoints.get(task.taskId) ?? []}
              />
            ))}
          </div>
        );
      })}
    </section>
  );
}

interface TaskCardProps {
  task: TaskState;
  waiting: boolean;
  orphaned?: OrphanedOutcome;
  checkpoints: readonly CheckpointEvent[];
}

function TaskCard({ task, waiting, orphaned, checkpoints }: TaskCardProps) {
  return (
    <article className="card" data-testid={`task-${task.taskId}`}>
      <header>
        <span className="type">{task.taskType}</span>
        <code className="id">{task.taskId}</code>
      </header>

      {waiting && (
        <p className="flag waiting" data-testid="waiting-flag">
          waiting on a human — see Questions
        </p>
      )}
      {orphaned && (
        <p className="flag orphaned" data-testid="orphaned-flag">
          re-trigger needed — {orphaned.type} reached no live pipeline instance
        </p>
      )}

      <Copyable label="input" text={JSON.stringify(task.input, null, 2)} />

      {task.status === "pending" && (
        <>
          <Copyable label="prompt" text={taskPrompt(task)} testId="prompt" />
          <Copyable label="command" text={commandHint(task)} testId="command" open />
        </>
      )}

      {task.data !== undefined && (
        <Copyable label="outcome" text={JSON.stringify(task.data, null, 2)} testId="outcome" />
      )}

      {checkpoints.map((checkpoint) => (
        <Checkpoint key={checkpoint.id} checkpoint={checkpoint} />
      ))}
    </article>
  );
}

function Checkpoint({ checkpoint }: { checkpoint: CheckpointEvent }) {
  const { phase, baseSha, files } = checkpoint.payload;
  return (
    <details className="checkpoint" data-testid={`checkpoint-${phase}`}>
      <summary>
        checkpoint: {phase} <code>{baseSha.slice(0, 8)}</code> · {files.length} files
      </summary>
      {files.map((file) => (
        <FileDiff key={file.path} file={file} />
      ))}
    </details>
  );
}

// A block a human copies out: the button when the browser allows it, the text
// itself either way — a dashboard that hides what it would copy is no use when
// the clipboard is unavailable, which it is over plain http on anything but
// localhost.
function Copyable({
  label,
  text,
  testId,
  open,
}: {
  label: string;
  text: string;
  testId?: string;
  open?: boolean;
}) {
  return (
    <details className="copyable" open={open}>
      <summary>
        {label}
        <button
          className="copy"
          onClick={(clicked) => {
            // The button is inside the summary, so its click would fold the
            // block away as well.
            clicked.preventDefault();
            // A denied or unfocused clipboard is not worth an unhandled rejection;
            // the text below the summary is there to copy by hand either way.
            void navigator.clipboard?.writeText(text).catch(() => {});
          }}
        >
          copy
        </button>
      </summary>
      <pre data-testid={testId}>{text}</pre>
    </details>
  );
}
