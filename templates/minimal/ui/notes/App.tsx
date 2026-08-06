import { useEffect, useRef, useState } from "react";
import {
  SessionTerminal,
  useOrchid,
  useOrchidClient,
  useProjection,
  type Envelope,
} from "event-orchid/react";
import { TaskDispatched, TaskSucceeded } from "event-orchid/react";
import { Tick } from "../../events/events.ts";

interface Note {
  id: string;
  n: number;
  taskId?: string;
  line?: string;
}

interface State {
  notes: Note[];
}

const initial: State = { notes: [] };

function notes(state: State, e: Envelope): State {
  if (Tick.is(e)) {
    const { n } = e.payload;
    return { notes: [...state.notes, { id: e.id, n }] };
  }
  if (TaskDispatched.is(e) && e.payload.taskType === "appendNote") {
    const { taskId } = e.payload;
    return {
      notes: state.notes.map((note) =>
        note.id === e.correlationId ? { ...note, taskId } : note,
      ),
    };
  }
  if (TaskSucceeded.is(e)) {
    const { taskId, data } = e.payload;
    if (!state.notes.some((note) => note.taskId === taskId)) return state;
    const line = typeof data["line"] === "string" ? data["line"] : "";
    return {
      notes: state.notes.map((note) => (note.taskId === taskId ? { ...note, line } : note)),
    };
  }
  return state;
}

interface Session {
  taskId: string;
  taskType: string;
  status: "running" | "exited";
}

// `reopenable` is the task types whose `sessionConfig` entry declares a `reopen`
// command — the rest have no session to bring back.
interface Sessions {
  sessions: Session[];
  reopenable: string[];
}

const noSessions: Sessions = { sessions: [], reopenable: [] };

function useSessions(): Sessions {
  const client = useOrchidClient();
  const [snapshot, setSnapshot] = useState<Sessions>(noSessions);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/sessions`, {
          signal: controller.signal,
        });
        setSnapshot((await response.json()) as Sessions);
      } catch {
        // Keep the last answer; the next poll is a second away.
      }
    };

    void load();
    const timer = setInterval(() => void load(), 1_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [client]);

  return snapshot;
}

export function App() {
  const { state, catchingUp } = useProjection(notes, initial);
  const { sessions, reopenable } = useSessions();
  const { emit } = useOrchid();
  const [watching, setWatching] = useState<string>();
  const next = Math.max(0, ...state.notes.map((note) => note.n)) + 1;
  const watched = sessions.find((session) => session.taskId === watching);

  return (
    <main>
      <h1>notes</h1>
      <button onClick={() => void emit(Tick.create({ n: next }))}>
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
        <TerminalPopup
          session={watched}
          reopenable={reopenable.includes(watched.taskType)}
          onClose={() => setWatching(undefined)}
        />
      ) : null}
    </main>
  );
}

function TerminalPopup({
  session,
  reopenable,
  onClose,
}: {
  session: Session;
  reopenable: boolean;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useOrchidClient();
  const [error, setError] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // The poll is what brings the terminal back up, a second later, with the
  // resumed conversation in it.
  const reopen = async () => {
    const path = `/api/sessions/${encodeURIComponent(session.taskId)}/reopen`;
    try {
      const response = await fetch(`${client.url}${path}`, { method: "POST" });
      setError(response.ok ? undefined : `reopen refused — ${response.status}`);
    } catch {
      setError("reopen failed — is the server up?");
    }
  };

  return (
    <dialog ref={dialog} onClose={onClose}>
      <header>
        session for {session.taskId} — {session.status}
        {session.status === "exited" && reopenable ? (
          <button onClick={() => void reopen()}>reopen session</button>
        ) : null}
        <button onClick={() => dialog.current?.close()}>close</button>
        {error !== undefined ? <span>{error}</span> : null}
      </header>
      <SessionTerminal taskId={session.taskId} running={session.status === "running"} />
    </dialog>
  );
}
