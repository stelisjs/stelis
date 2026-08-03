// A UI is a participant like any other: it folds the log with a pure reducer and
// emits events back. Everything below comes from the one SSE firehose — history
// first, then live — so a reload rebuilds the same view. Everything except the
// sessions, which are not in the log at all: see `useSessions`.
import { useEffect, useRef, useState } from "react";
import {
  SessionTerminal,
  useOrchid,
  useOrchidClient,
  useProjection,
  type Envelope,
} from "event-orchid/react";
import { TaskDispatched, TaskSucceeded } from "event-orchid/react";

interface Note {
  // The `Tick` this note is for. Its own count is display only: the button below
  // and the timer feeder can pick the same number, and they are still two ticks.
  id: string;
  n: number;
  // The task dispatched for this tick, once that dispatch has been folded. It is
  // what addresses the session working the note, and so its terminal.
  taskId?: string;
  // Filled in when the task that was dispatched for this tick succeeds.
  line?: string;
}

interface State {
  notes: Note[];
}

const initial: State = { notes: [] };

// Pure: replayed over the whole log on mount, and in development run twice per
// event, so it may not touch anything outside its arguments.
function notes(state: State, e: Envelope): State {
  if (e.type === "Tick") {
    const { n } = e.payload as { n: number };
    return { notes: [...state.notes, { id: e.id, n }] };
  }
  // `appendNote` is the task's key in `config.tasks`. Naming it matters: an
  // `orchid.ask` a session raises while working the note is dispatched against
  // that task, so it shares the tick's correlation, and its answers are not a
  // note's line.
  if (TaskDispatched.is(e) && e.payload.taskType === "appendNote") {
    // A `Tick` starts a story and everything descending from it carries that
    // correlation — which is what ties this dispatch back to its own tick.
    const { taskId } = e.payload;
    return {
      notes: state.notes.map((note) =>
        note.id === e.correlationId ? { ...note, taskId } : note,
      ),
    };
  }
  if (TaskSucceeded.is(e)) {
    const { taskId, data } = e.payload;
    // Not every completion is a note's — an ask raised while working one
    // completes here too.
    if (!state.notes.some((note) => note.taskId === taskId)) return state;
    const line = typeof data["line"] === "string" ? data["line"] : "";
    return {
      notes: state.notes.map((note) => (note.taskId === taskId ? { ...note, line } : note)),
    };
  }
  return state;
}

// One task session, as `GET /api/sessions` reports it.
interface Session {
  taskId: string;
  status: "running" | "exited";
}

// Which notes have a session working them, and whether it is still alive. Sessions
// live in the running process's memory rather than in the log, so this is polled
// over HTTP instead of folded. A session outlives its task — the host keeps the
// last finished ones with their scrollback — so a note that already has its line
// still has a terminal to read.
function useSessions(): Session[] {
  const client = useOrchidClient();
  const [sessions, setSessions] = useState<Session[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/sessions`, {
          signal: controller.signal,
        });
        const body = (await response.json()) as { sessions: Session[] };
        setSessions(body.sessions);
      } catch {
        // A dropped poll keeps the last answer rather than emptying the list; the
        // next one is a second away.
      }
    };

    void load();
    const timer = setInterval(() => void load(), 1_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [client]);

  return sessions;
}

export function App() {
  const { state, catchingUp } = useProjection(notes, initial);
  const sessions = useSessions();
  // The generic write path: the server validates the event against the registry
  // this project declares in `config.ts`.
  const { emit } = useOrchid();
  // Which session's terminal is open, by task id. One at a time: a terminal is a
  // thing to read, not a panel to arrange.
  const [watching, setWatching] = useState<string>();
  const next = Math.max(0, ...state.notes.map((note) => note.n)) + 1;
  const watched = sessions.find((session) => session.taskId === watching);

  return (
    <main>
      <h1>notes</h1>
      <button onClick={() => void emit({ type: "Tick", payload: { n: next } })}>
        Tick {next}
      </button>
      {catchingUp ? <p>Catching up…</p> : null}
      <ul>
        {state.notes.map((note) => {
          const session = sessions.find((entry) => entry.taskId === note.taskId);
          return (
            <li key={note.id}>
              tick {note.n} — {note.line ?? "waiting for a worker"}
              {session !== undefined ? (
                <button onClick={() => setWatching(session.taskId)}>
                  terminal ({session.status})
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {watched !== undefined ? (
        <TerminalPopup session={watched} onClose={() => setWatching(undefined)} />
      ) : null}
    </main>
  );
}

// The session's terminal over the page, in a modal the browser manages: `Esc`
// closes it, and closing unmounts the terminal. Nothing is lost by that — the
// server replays the scrollback to whoever connects next.
function TerminalPopup({ session, onClose }: { session: Session; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} onClose={onClose}>
      <header>
        session for {session.taskId} — {session.status}
        <button onClick={() => dialog.current?.close()}>close</button>
      </header>
      {/* A running session takes keystrokes, so this is the agent's own terminal
          and not a recording of it. An exited one stays readable. */}
      <SessionTerminal taskId={session.taskId} running={session.status === "running"} />
    </dialog>
  );
}
