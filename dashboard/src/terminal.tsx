// One real terminal, rendered through xterm over a WebSocket the server exposes.
// Parameterised by the path it connects to: a launch entry's terminal and a task
// session's are the same thing addressed differently.

import { useEffect, useRef } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { useOrchidClient } from "event-orchid/react";
import "@xterm/xterm/css/xterm.css";

export interface TerminalPaneProps {
  // The WebSocket path, e.g. `/api/launch/worker/terminal`.
  path: string;
  // A live PTY takes keystrokes; a dead one's scrollback stays readable.
  running: boolean;
  // A terminal fitted while hidden has no dimensions to fit to, so this is what
  // re-fits it on the way back in.
  visible: boolean;
  testId: string;
}

export function TerminalPane({ path, running, visible, testId }: TerminalPaneProps) {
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
    // only runs once there is something to render.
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

      socket = new WebSocket(client.url.replace(/^http/, "ws") + path);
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
  }, [client, path]);

  useEffect(() => {
    if (visible) fit.current?.fit();
  }, [visible]);

  useEffect(() => {
    if (term.current !== undefined) term.current.options.disableStdin = !running;
  }, [running]);

  return (
    <div
      ref={holder}
      data-testid={testId}
      className={running ? "terminal" : "terminal dead"}
      style={{ display: visible ? undefined : "none" }}
    />
  );
}
