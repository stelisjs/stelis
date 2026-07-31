// A UI is a participant like any other: it folds the log with a pure reducer and
// emits events back. Everything below comes from the one SSE firehose — history
// first, then live — so a reload rebuilds the same view.
import { useOrchid, useProjection, type Envelope } from "event-orchid/react";
import { TaskDispatched, TaskSucceeded } from "event-orchid/react";

interface Note {
  // The `Tick` this note is for. Its own count is display only: the button below
  // and the timer feeder can pick the same number, and they are still two ticks.
  id: string;
  n: number;
  // Filled in when the task that was dispatched for this tick succeeds.
  line?: string;
}

interface State {
  notes: Note[];
  // Which note each dispatched task belongs to, so an outcome finds it.
  noteOf: Record<string, string>;
}

const initial: State = { notes: [], noteOf: {} };

// Pure: replayed over the whole log on mount, and in development run twice per
// event, so it may not touch anything outside its arguments.
function notes(state: State, e: Envelope): State {
  if (e.type === "Tick") {
    const { n } = e.payload as { n: number };
    return { ...state, notes: [...state.notes, { id: e.id, n }] };
  }
  // `appendNote` is the task's key in `config.tasks`. Naming it matters: an
  // `orchid.ask` a session raises while working the note is dispatched against
  // that task, so it shares the tick's correlation, and its answers are not a
  // note's line.
  if (TaskDispatched.is(e) && e.payload.taskType === "appendNote") {
    // A `Tick` starts a story and everything descending from it carries that
    // correlation — which is what ties this dispatch back to its own tick.
    const { taskId } = e.payload;
    return { ...state, noteOf: { ...state.noteOf, [taskId]: e.correlationId } };
  }
  if (TaskSucceeded.is(e)) {
    const { taskId, data } = e.payload;
    const noteId = state.noteOf[taskId];
    if (noteId === undefined) return state;
    const line = typeof data["line"] === "string" ? data["line"] : "";
    return {
      ...state,
      notes: state.notes.map((note) => (note.id === noteId ? { ...note, line } : note)),
    };
  }
  return state;
}

export function App() {
  const { state, catchingUp } = useProjection(notes, initial);
  // The generic write path: the server validates the event against the registry
  // this project declares in `config.ts`.
  const { emit } = useOrchid();
  const next = Math.max(0, ...state.notes.map((note) => note.n)) + 1;

  return (
    <main>
      <h1>notes</h1>
      <button onClick={() => void emit({ type: "Tick", payload: { n: next } })}>
        Tick {next}
      </button>
      {catchingUp ? <p>Catching up…</p> : null}
      <ul>
        {state.notes.map((note) => (
          <li key={note.id}>
            tick {note.n} — {note.line ?? "waiting for a worker"}
          </li>
        ))}
      </ul>
    </main>
  );
}
