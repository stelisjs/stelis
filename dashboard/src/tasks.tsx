// The task list: every task as one flat table in dispatch order, which is the
// order a claim would take them in. A row opens into a card carrying what someone
// would need to pick the work up — the prompt an agent is given, the command that
// starts it, and, once it is done, what it reported — plus where the work went:
// the pipeline that dispatched it, and the launch terminal working it when the
// claim came from one.

import { useState } from "react";
import { commandHint, taskPrompt, type TaskState } from "event-orchid/react";
import type { OrphanedOutcome, PipelineInstance } from "./api.ts";
import { FileDiff } from "./diff.tsx";
import { listedTasks, type CheckpointEvent, type DashboardState } from "./fold.ts";

// The origin a launch-hosted worker claims under: `launch:<entry>`.
const LAUNCH_ORIGIN = "launch:";

export interface TaskListProps {
  state: DashboardState;
  // Tasks with a question open against them: derived from the asks, not from a
  // status of their own.
  awaiting: ReadonlySet<string>;
  orphaned: ReadonlyMap<string, OrphanedOutcome>;
  // Live instances, for naming the pipeline a task belongs to.
  pipelines: readonly PipelineInstance[];
  // Sends the event log to the task's pipeline.
  onShowEvents(query: string): void;
  // Opens the launch terminal the claiming worker runs in.
  onShowSession(entry: string): void;
}

export function TaskList({
  state,
  awaiting,
  orphaned,
  pipelines,
  onShowEvents,
  onShowSession,
}: TaskListProps) {
  const tasks = listedTasks(state);
  const [opened, setOpened] = useState<string>();
  const pipelineNames = new Map(pipelines.map((p) => [p.pipelineId, p.name]));
  return (
    <section data-testid="tasks">
      {tasks.length === 0 && <p>No task has been dispatched.</p>}
      <table>
        <tbody>
          {tasks.map((task) => (
            <TaskRow
              key={task.taskId}
              task={task}
              waiting={awaiting.has(task.taskId)}
              orphaned={orphaned.get(task.taskId)}
              checkpoints={state.checkpoints.get(task.taskId) ?? []}
              pipelineName={
                task.pipelineId === undefined ? undefined : pipelineNames.get(task.pipelineId)
              }
              opened={opened === task.taskId}
              onToggle={() => setOpened(opened === task.taskId ? undefined : task.taskId)}
              onShowEvents={onShowEvents}
              onShowSession={onShowSession}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface TaskRowProps {
  task: TaskState;
  waiting: boolean;
  orphaned?: OrphanedOutcome;
  checkpoints: readonly CheckpointEvent[];
  pipelineName?: string;
  opened: boolean;
  onToggle(): void;
  onShowEvents(query: string): void;
  onShowSession(entry: string): void;
}

function TaskRow({
  task,
  waiting,
  orphaned,
  checkpoints,
  pipelineName,
  opened,
  onToggle,
  onShowEvents,
  onShowSession,
}: TaskRowProps) {
  return (
    <>
      <tr data-testid={`task-row-${task.taskId}`} className="event" onClick={onToggle}>
        <td>
          <span className={`flag ${task.status}`}>{task.status}</span>
        </td>
        <td className="type">{task.taskType}</td>
        <td>
          {task.pipelineId !== undefined && (
            <button
              data-testid="task-pipeline"
              onClick={(clicked) => {
                // The button sits in a row whose click opens the details.
                clicked.stopPropagation();
                onShowEvents(task.pipelineId!);
              }}
            >
              {pipelineName ?? task.pipelineId.slice(0, 8)}
            </button>
          )}
        </td>
        <td>{task.dispatchedAt.toLocaleString()}</td>
        <td>
          {waiting && <span className="flag waiting">waiting on a human</span>}{" "}
          {orphaned !== undefined && <span className="flag orphaned">re-trigger needed</span>}
        </td>
      </tr>
      {opened && (
        <tr>
          <td colSpan={5}>
            <ClaimedBy claimedBy={task.claimedBy} onShowSession={onShowSession} />
            <TaskCard task={task} waiting={waiting} orphaned={orphaned} checkpoints={checkpoints} />
          </td>
        </tr>
      )}
    </>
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

// Where the claim came from, once there has been one — and the way into the
// terminal it runs in, when the origin names a launch entry.
function ClaimedBy({
  claimedBy,
  onShowSession,
}: {
  claimedBy?: string;
  onShowSession(entry: string): void;
}) {
  if (claimedBy === undefined) return null;
  return (
    <p data-testid="claimed-by">
      claimed by <code>{claimedBy}</code>
      {claimedBy.startsWith(LAUNCH_ORIGIN) && (
        <button
          data-testid="task-session"
          className="session"
          onClick={() => onShowSession(claimedBy.slice(LAUNCH_ORIGIN.length))}
        >
          open terminal
        </button>
      )}
    </p>
  );
}
