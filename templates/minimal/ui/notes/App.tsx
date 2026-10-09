import { useEffect, useRef, useState } from "react";
import { SessionTerminal, useStelis, useStelisClient, useProjection } from "stelisjs/react";
import { RequestTick } from "../../commands/commands.ts";
import { Chat } from "./Chat.tsx";
import { initial, notes } from "./projection.ts";

interface Run {
  runId: string;
  runType: string;
  status: "running" | "exited";
  // Set per run: a step whose `execute` declared a `reopen` command.
  reopenable?: boolean;
}

function useRuns(): Run[] {
  const client = useStelisClient();
  const [runs, setRuns] = useState<Run[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/terminals`, {
          signal: controller.signal,
        });
        setRuns(((await response.json()) as { terminals: Run[] }).terminals);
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

  return runs;
}

export function App() {
  const { state, catchingUp } = useProjection(notes, initial);
  const runs = useRuns();
  const { send } = useStelis();
  const [watching, setWatching] = useState<string>();
  const watched = runs.find((run) => run.runId === watching);

  return (
    <main>
      <h1>notes</h1>
      <button onClick={() => void send(RequestTick.create({}))}>Tick</button>
      {catchingUp ? <p>Catching up…</p> : null}
      <ul>
        {state.notes.map((note) => {
          const run = runs.find((entry) => entry.runId === note.runId);
          return (
            <li key={note.id}>
              tick {note.n}: {note.line ?? "waiting for a worker"}
              {run !== undefined ? (
                <button onClick={() => setWatching(run.runId)}>terminal ({run.status})</button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {watched !== undefined ? (
        <TerminalPopup
          run={watched}
          reopenable={watched.reopenable === true}
          onClose={() => setWatching(undefined)}
        />
      ) : null}
      <Chat
        hasTerminal={(runId) => runs.some((run) => run.runId === runId)}
        onWatch={setWatching}
      />
    </main>
  );
}

function TerminalPopup({
  run,
  reopenable,
  onClose,
}: {
  run: Run;
  reopenable: boolean;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useStelisClient();
  const [error, setError] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // The poll is what brings the terminal back up, a second later, with the
  // resumed conversation in it.
  const reopen = async () => {
    const path = `/api/runs/${encodeURIComponent(run.runId)}/reopen`;
    try {
      const response = await fetch(`${client.url}${path}`, { method: "POST" });
      setError(response.ok ? undefined : `reopen refused: ${response.status}`);
    } catch {
      setError("reopen failed. Is the server up?");
    }
  };

  return (
    <dialog ref={dialog} onClose={onClose}>
      <header>
        run {run.runId}: {run.status}
        {run.status === "exited" && reopenable ? (
          <button onClick={() => void reopen()}>reopen session</button>
        ) : null}
        <button onClick={() => dialog.current?.close()}>close</button>
        {error !== undefined ? <span>{error}</span> : null}
      </header>
      <SessionTerminal runId={run.runId} running={run.status === "running"} />
    </dialog>
  );
}
