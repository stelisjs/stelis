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
  if (e.type === "Tick") {
    const { n } = e.payload as { n: number };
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
  status: "running" | "exited";
}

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

  return sessions;
}

export function App() {
  const { state, catchingUp } = useProjection(notes, initial);
  const sessions = useSessions();
  const { emit } = useOrchid();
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
      <SessionTerminal taskId={session.taskId} running={session.status === "running"} />
    </dialog>
  );
}
