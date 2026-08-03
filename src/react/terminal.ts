// One real terminal, rendered through xterm over the WebSocket the server
// exposes for it. A task session's terminal and a launch entry's are the same
// thing addressed differently, so both components here are one implementation
// behind the path it connects to.
//
// The socket URL comes from the provider's base URL, not from the page's own
// origin: a UI is served on a port of its own, next to the server rather than by
// it.

import { createElement, useEffect, useRef } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { useOrchidClient } from "./provider.js";

export interface TerminalProps {
  // A live PTY takes keystrokes; a dead one's scrollback stays readable.
  // Liveness is `GET /api/sessions` (or `/api/launch`); a UI that does not read
  // it gets a terminal that accepts input the server drops.
  running?: boolean;
  // False hides the terminal without unmounting it, which is how scrollback
  // survives a tab switch. A terminal fitted while hidden has no dimensions to
  // fit to, so this is also what re-fits it on the way back in.
  visible?: boolean;
  // Defaults to `terminal-<task id>` / `terminal-<entry name>`.
  testId?: string;
}

export interface SessionTerminalProps extends TerminalProps {
  taskId: string;
}

/**
 * The terminal of the task session working a task — what `claimedBy` names as
 * `session:<taskId>`. Renders nothing until xterm has loaded, and stays readable
 * after the session exits.
 */
export function SessionTerminal({ taskId, ...props }: SessionTerminalProps) {
  return createElement(TerminalPane, {
    ...props,
    path: `/api/sessions/${encodeURIComponent(taskId)}/terminal`,
    name: taskId,
  });
}

export interface LaunchTerminalProps extends TerminalProps {
  name: string;
}

/** The terminal of a launch entry — the command `orchid start` supervises. */
export function LaunchTerminal({ name, ...props }: LaunchTerminalProps) {
  return createElement(TerminalPane, {
    ...props,
    path: `/api/launch/${encodeURIComponent(name)}/terminal`,
    name,
  });
}

interface TerminalPaneProps extends TerminalProps {
  // The WebSocket path, e.g. `/api/launch/worker/terminal`.
  path: string;
  // What the terminal addresses, for the default test id.
  name: string;
}

function TerminalPane({
  path,
  name,
  running = true,
  visible = true,
  testId,
}: TerminalPaneProps) {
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
    // only runs once there is something to render — a UI that renders no
    // terminal loads none of it.
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        // Not optional: without the stylesheet xterm's rows have no layout. The
        // bundler serving the UI turns this into the side effect of injecting it.
        import("@xterm/xterm/css/xterm.css"),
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

  return createElement("div", {
    ref: holder,
    "data-testid": testId ?? `terminal-${name}`,
    className: running ? "terminal" : "terminal dead",
    style: visible ? undefined : { display: "none" },
  });
}
