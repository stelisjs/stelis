import { createElement, useEffect, useRef } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { useStelisClient } from "./provider.js";
import { useInChatShadow } from "./chat-portal.js";

export interface TerminalProps {
  running?: boolean;
  visible?: boolean;
  testId?: string;
}

export interface SessionTerminalProps extends TerminalProps {
  runId: string;
}

/**
 * The terminal of a workflow step or bot session. Renders nothing until xterm
 * has loaded, and stays readable after the run exits.
 */
export function SessionTerminal({ runId, ...props }: SessionTerminalProps) {
  return createElement(TerminalPane, {
    ...props,
    path: `/api/runs/${encodeURIComponent(runId)}/terminal`,
    name: runId,
  });
}

interface TerminalPaneProps extends TerminalProps {
  path: string;
  name: string;
}

function TerminalPane({ path, name, running = true, visible = true, testId }: TerminalPaneProps) {
  const client = useStelisClient();
  const inChatShadow = useInChatShadow();
  const holder = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);
  const runningRef = useRef(running);
  runningRef.current = running;

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | undefined;
    let opened: Terminal | undefined;
    let onWindowResize: (() => void) | undefined;
    let observer: ResizeObserver | undefined;

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        inChatShadow ? Promise.resolve() : import("@xterm/xterm/css/xterm.css"),
      ]);
      if (cancelled || holder.current === null) return;

      opened = new Terminal({ scrollback: 5_000, disableStdin: !runningRef.current });
      const fitAddon = new FitAddon();
      opened.loadAddon(fitAddon);
      opened.open(holder.current);
      term.current = opened;
      fit.current = fitAddon;

      socket = new WebSocket(client.url.replace(/^http/, "ws") + path);
      const send = (message: object) => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      };
      socket.onmessage = (event) => opened?.write(String(event.data));
      socket.onopen = () => send({ type: "resize", cols: opened!.cols, rows: opened!.rows });
      opened.onData((data) => send({ type: "input", data }));
      opened.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));

      onWindowResize = () => fitAddon.fit();
      window.addEventListener("resize", onWindowResize);
      observer = new ResizeObserver(() => fitAddon.fit());
      observer.observe(holder.current);
      fitAddon.fit();
    })();

    return () => {
      cancelled = true;
      if (onWindowResize !== undefined) window.removeEventListener("resize", onWindowResize);
      observer?.disconnect();
      socket?.close();
      opened?.dispose();
      term.current = undefined;
      fit.current = undefined;
    };
  }, [client, path, inChatShadow]);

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
