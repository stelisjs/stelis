// The run list: every dispatch — a run of its task — as one flat table, in
// dispatch order until a column header is clicked, dispatch order being the
// order a claim would take them in. A row opens into a card carrying what
// someone would need to pick the work up — the prompt an agent is given, the
// command that starts it, and, once it is done, what it reported — plus where
// the work went: the pipeline that dispatched it, and the task session's own
// terminal when orchid spawned one for it.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import {
  commandHint,
  isTerminal,
  SessionTerminal,
  useOrchidClient,
  type TaskState,
} from "event-orchid/react";
import { failure, reason, useTaskPrompt, type PipelineInstance, type SessionHealth } from "./api.ts";
import { FileDiff } from "./diff.tsx";
import { listedTasks, type CheckpointEvent, type DashboardState } from "./fold.ts";
import { LogText } from "./logs.tsx";
import { DataTable, useOneExpanded } from "./table.tsx";

// The origins a hosted terminal claims under: a task session's
// `session:<task id>`, a cron script's `cron:<task id>`. Either way orchid
// recorded what the process wrote.
const SESSION_ORIGIN = "session:";
const CRON_ORIGIN = "cron:";

const hostedTerminal = (claimedBy?: string) =>
  claimedBy?.startsWith(SESSION_ORIGIN) || claimedBy?.startsWith(CRON_ORIGIN);

// What kind of process wrote the terminal, for the labels beside it.
const terminalLabel = (claimedBy?: string) =>
  claimedBy?.startsWith(CRON_ORIGIN) ? "cron script" : "task session";

export interface RunListProps {
  state: DashboardState;
  // Runs with a question open against them: derived from the asks, not from a
  // status of their own.
  awaiting: ReadonlySet<string>;
  // Live instances, for naming the pipeline a run belongs to.
  pipelines: readonly PipelineInstance[];
  // Live sessions, for the terminal an expanded row renders.
  sessions: readonly SessionHealth[];
  // Task types whose `sessionConfig` entry declares a `reopen` command, gating
  // the reopen action on finished runs.
  reopenable: readonly string[];
  // A task-type substring narrowing the table. Lifted into `App` so the tasks
  // tab can send a task straight to its runs.
  filter: string;
  onFilter(filter: string): void;
  // Sends the event log to the run's pipeline.
  onShowEvents(query: string): void;
  // Opens the logs tab on this run's recorded session output.
  onShowLogs(taskId: string): void;
}

// A run and what the row shows beside it, which is what the columns sort on.
interface ListedRun {
  task: TaskState;
  waiting: boolean;
  pipelineName?: string;
}

export function RunList({
  state,
  awaiting,
  pipelines,
  sessions,
  reopenable,
  filter,
  onFilter,
  onShowEvents,
  onShowLogs,
}: RunListProps) {
  const query = filter.trim();
  const rows = useMemo<ListedRun[]>(() => {
    const pipelineNames = new Map(pipelines.map((p) => [p.pipelineId, p.name]));
    return listedTasks(state)
      .filter((task) => task.taskType.includes(query))
      .map((task) => ({
        task,
        waiting: awaiting.has(task.taskId),
        pipelineName:
          task.pipelineId === undefined ? undefined : pipelineNames.get(task.pipelineId),
      }));
  }, [state, awaiting, pipelines, query]);

  const columns = useMemo<ColumnDef<ListedRun>[]>(
    () => [
      {
        id: "status",
        header: "status",
        accessorFn: ({ task }) => task.status,
        cell: ({ row }) => (
          <span className={`flag ${row.original.task.status}`}>{row.original.task.status}</span>
        ),
      },
      {
        id: "type",
        header: "task",
        accessorFn: ({ task }) => task.taskType,
        meta: { className: "type" },
      },
      {
        id: "pipeline",
        header: "pipeline",
        accessorFn: pipelineLabel,
        cell: ({ row }) => {
          const { pipelineId } = row.original.task;
          if (pipelineId === undefined) return null;
          return (
            <button
              data-testid="task-pipeline"
              onClick={(clicked) => {
                // The button sits in a row whose click opens the details.
                clicked.stopPropagation();
                onShowEvents(pipelineId);
              }}
            >
              {pipelineLabel(row.original)}
            </button>
          );
        },
      },
      {
        id: "dispatched",
        header: "dispatched",
        accessorFn: ({ task }) => task.dispatchedAt,
        cell: ({ row }) => row.original.task.dispatchedAt.toLocaleString(),
      },
      {
        id: "flags",
        header: "",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.waiting && <span className="flag waiting">waiting on a human</span>,
      },
    ],
    [onShowEvents],
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: ({ task }) => task.taskId,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <section data-testid="runs">
      <input
        className="filter"
        data-testid="run-filter"
        placeholder="filter by task type"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      {rows.length === 0 && (
        <p>
          {query === ""
            ? "No run yet — dispatching a task is what creates one."
            : `No run has a task type matching “${query}”.`}
        </p>
      )}
      <DataTable
        table={table}
        testId={(row) => `run-row-${row.original.task.taskId}`}
        expanded={({ original: { task, waiting } }) => (
          <>
            <ClaimedBy
              taskId={task.taskId}
              claimedBy={task.claimedBy}
              onShowLogs={onShowLogs}
            />
            <TaskCard
              task={task}
              waiting={waiting}
              checkpoints={state.checkpoints.get(task.taskId) ?? []}
            />
            <Session
              task={task}
              session={sessions.find((s) => s.taskId === task.taskId)}
              reopenable={reopenable.includes(task.taskType)}
            />
          </>
        )}
      />
    </section>
  );
}

// What the pipeline column shows and sorts by: the instance's name once there is
// one to read, and enough of the id to tell two apart until then.
function pipelineLabel({ task, pipelineName }: ListedRun): string {
  if (task.pipelineId === undefined) return "";
  return pipelineName ?? task.pipelineId.slice(0, 8);
}

interface TaskCardProps {
  task: TaskState;
  waiting: boolean;
  checkpoints: readonly CheckpointEvent[];
}

function TaskCard({ task, waiting, checkpoints }: TaskCardProps) {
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
      <Copyable label="input" text={JSON.stringify(task.input, null, 2)} />

      {task.status === "pending" && (
        <>
          <Prompt taskId={task.taskId} />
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

function Prompt({ taskId }: { taskId: string }) {
  const { prompt, error } = useTaskPrompt(taskId);
  // `null` is an answer: this task type defines no prompt, and its input above is
  // the whole brief. Distinct from the fetch not having landed yet.
  const text =
    prompt === null ? "no prompt — this task type defines none" : prompt ?? error ?? "loading…";
  return <Copyable label="prompt" text={text} testId="prompt" />;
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

// Driven by the session snapshot rather than by `claimedBy`: a session exists
// from the moment it is spawned, before it has claimed anything, and is gone
// after a restart even though its claim is still in the log.
function Session({
  task,
  session,
  reopenable,
}: {
  task: TaskState;
  session?: SessionHealth;
  reopenable: boolean;
}) {
  // Reopen is for a finished run a task session worked — a human's claim has no
  // session to reattach to — and only while no terminal is open on it.
  const reopen =
    reopenable &&
    isTerminal(task.status) &&
    task.claimedBy?.startsWith(SESSION_ORIGIN) === true &&
    session?.status !== "running";

  if (session !== undefined) {
    return (
      <div className="session-terminal" data-testid={`session-${session.taskId}`}>
        <p>
          <span className={`flag ${session.status}`}>{session.status}</span>{" "}
          {terminalLabel(task.claimedBy)}
          {session.status === "exited" && session.exitCode !== undefined
            ? ` — exit ${session.exitCode}`
            : null}
          {reopen && <ReopenButton taskId={task.taskId} />}
        </p>
        <SessionTerminal taskId={session.taskId} running={session.status === "running"} />
      </div>
    );
  }

  // No live session, but the claim says one worked this task: the PTY is gone —
  // dropped to make room, or lost with the process that hosted it — and what it
  // wrote is in Postgres. Text where the terminal was; there is nothing to type into.
  if (!hostedTerminal(task.claimedBy)) return null;
  return (
    <div data-testid={`session-log-${task.taskId}`}>
      <p>
        <span className="flag exited">recorded</span> {terminalLabel(task.claimedBy)} — output
        kept after the {task.claimedBy?.startsWith(CRON_ORIGIN) ? "run" : "session"}
        {reopen && <ReopenButton taskId={task.taskId} />}
      </p>
      <LogText taskId={task.taskId} />
    </div>
  );
}

// Asks the server to spawn the entry's `reopen` command against this run. The
// session poll is what brings the terminal up afterwards, so success here only
// keeps the button disabled until the snapshot catches up and hides it.
function ReopenButton({ taskId }: { taskId: string }) {
  const client = useOrchidClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const reopen = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const path = `/api/sessions/${encodeURIComponent(taskId)}/reopen`;
      const response = await fetch(`${client.url}${path}`, { method: "POST" });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(failure(response, body));
    } catch (err) {
      setError(reason(err));
      setBusy(false);
    }
  };

  return (
    <>
      <button
        data-testid={`reopen-${taskId}`}
        className="session"
        disabled={busy}
        onClick={() => void reopen()}
      >
        reopen session
      </button>
      {error !== undefined && <span className="flag failed">{error}</span>}
    </>
  );
}

// Where the claim came from, once there has been one — and the way into what it
// wrote: the log a task session left behind.
function ClaimedBy({
  taskId,
  claimedBy,
  onShowLogs,
}: {
  taskId: string;
  claimedBy?: string;
  onShowLogs(taskId: string): void;
}) {
  if (claimedBy === undefined) return null;
  return (
    <p data-testid="claimed-by">
      claimed by <code>{claimedBy}</code>
      {hostedTerminal(claimedBy) && (
        <button data-testid="task-logs" className="session" onClick={() => onShowLogs(taskId)}>
          open recorded log
        </button>
      )}
    </p>
  );
}
