// The launch panel: a tab strip of the entries `orchid start` launched, and one
// real terminal per entry, rendered through xterm over the WebSocket the server
// exposes. Terminals stay mounted while another entry (or another dashboard tab)
// is shown — surviving scrollback is the point of having them.

import { useEffect, useRef } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { useOrchidClient } from "event-orchid/react";
import type { LaunchHealth, Snapshot } from "./api.ts";
import "@xterm/xterm/css/xterm.css";

export interface LaunchProps {
  snapshot: Snapshot<{ launch: LaunchHealth[] }>;
  // Whether the dashboard's launch tab is the one on screen. A terminal fitted
  // while hidden has no dimensions to fit to, so this is what re-fits it.
  shown: boolean;
  // Which entry's terminal is picked. Lifted to the app so a task's session
  // link can land on the terminal working it.
  selected?: string;
  onSelect(name: string): void;
}

export function Launch({ snapshot, shown, selected, onSelect }: LaunchProps) {
  const entries = snapshot.value.launch;
  // Falls back to the first entry until a tab is picked (or if one disappears).
  const current = entries.some((entry) => entry.name === selected)
    ? selected
    : entries[0]?.name;

  return (
    <section data-testid="launch">
      {snapshot.error !== undefined && (
        <p className="flag orphaned">Showing the last good read — refresh failed: {snapshot.error}</p>
      )}
      {entries.length === 0 && <p>This project declares no launch entries.</p>}
      <nav className="launch-tabs">
        {entries.map((entry) => (
          <button
            key={entry.name}
            data-testid={`launch-${entry.name}`}
            className={entry.name === current ? "tab current" : "tab"}
            onClick={() => onSelect(entry.name)}
          >
            <span className={`flag ${entry.status}`}>{entry.status}</span> {entry.name}
            {entry.restarts > 0 ? ` (${entry.restarts} restarts)` : null}
            {entry.status === "stopped" && entry.exitCode !== undefined
              ? ` — exit ${entry.exitCode}`
              : null}
          </button>
        ))}
      </nav>
      {entries.map((entry) => (
        <TerminalPane
          key={entry.name}
          name={entry.name}
          running={entry.status === "running"}
          visible={shown && entry.name === current}
        />
      ))}
    </section>
  );
}

interface TerminalPaneProps {
  name: string;
  running: boolean;
  visible: boolean;
}

function TerminalPane({ name, running, visible }: TerminalPaneProps) {
  const client = useOrchidClient();
  const holder = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | undefined;
    let opened: Terminal | undefined;
    let onWindowResize: (() => void) | undefined;

    // Imported here rather than at the top: xterm needs a real browser, and this
    // only runs once an entry actually exists to render.
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (cancelled || holder.current === null) return;

      opened = new Terminal({ scrollback: 5_000 });
      const fitAddon = new FitAddon();
      opened.loadAddon(fitAddon);
      opened.open(holder.current);
      term.current = opened;
      fit.current = fitAddon;

      const url =
        client.url.replace(/^http/, "ws") +
        `/api/launch/${encodeURIComponent(name)}/terminal`;
      socket = new WebSocket(url);
      const send = (message: object) => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      };
      // Scrollback, then live output.
      socket.onmessage = (event) => opened?.write(String(event.data));
      // The PTY has to be told the size or anything full-screen wraps wrong.
      socket.onopen = () => send({ type: "resize", cols: opened!.cols, rows: opened!.rows });
      opened.onData((data) => send({ type: "input", data }));
      opened.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));

      onWindowResize = () => fitAddon.fit();
      window.addEventListener("resize", onWindowResize);
      fitAddon.fit();
    })();

    return () => {
      cancelled = true;
      if (onWindowResize !== undefined) window.removeEventListener("resize", onWindowResize);
      socket?.close();
      opened?.dispose();
      term.current = undefined;
      fit.current = undefined;
    };
  }, [client, name]);

  // A hidden terminal has no dimensions to fit to, so the fit happens on the
  // way back in.
  useEffect(() => {
    if (visible) fit.current?.fit();
  }, [visible]);

  // A dead entry's terminal stays readable; its input greys out.
  useEffect(() => {
    if (term.current !== undefined) term.current.options.disableStdin = !running;
  }, [running]);

  return (
    <div
      ref={holder}
      data-testid={`terminal-${name}`}
      className={running ? "terminal" : "terminal dead"}
      style={{ display: visible ? undefined : "none" }}
    />
  );
}
