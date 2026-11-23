import { useEffect, useRef } from "react";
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
 * The terminal of a handler step or bot session. Renders nothing until xterm
 * has loaded, and stays readable after the run exits.
 */
export function SessionTerminal({ runId, ...props }: SessionTerminalProps) {
  return (
    <TerminalPane
      {...props}
      path={`/api/runs/${encodeURIComponent(runId)}/terminal`}
      name={runId}
    />
  );
}

const FONT_FAMILY = [
  '"SF Mono"',
  "Menlo",
  "Monaco",
  '"Cascadia Mono"',
  "Consolas",
  '"DejaVu Sans Mono"',
  '"Liberation Mono"',
  '"Symbols Nerd Font Mono"',
  '"MesloLGS Nerd Font"',
  '"JetBrainsMono Nerd Font"',
  "monospace",
].join(", ");

const THEME = {
  background: "#282c34",
  foreground: "#ffffff",
  cursor: "#ffffff",
  cursorAccent: "#282c34",
  selectionBackground: "#5a7898",
  selectionForeground: "#ffffff",
  black: "#1d1f21",
  red: "#cc6666",
  green: "#b5bd68",
  yellow: "#f0c674",
  blue: "#81a2be",
  magenta: "#b294bb",
  cyan: "#8abeb7",
  white: "#c5c8c6",
  brightBlack: "#666666",
  brightRed: "#d54e53",
  brightGreen: "#b9ca4a",
  brightYellow: "#e7c547",
  brightBlue: "#7aa6da",
  brightMagenta: "#c397d8",
  brightCyan: "#70c0b1",
  brightWhite: "#eaeaea",
};

const FOCUS_IN = "\x1b[I";
const FOCUS_OUT = "\x1b[O";
const META_ENTER = "\x1b\r";

interface TerminalPaneProps extends TerminalProps {
  path: string;
  name: string;
}

function TerminalPane({
  path,
  name,
  running = true,
  visible = true,
  testId,
}: TerminalPaneProps) {
  const client = useStelisClient();
  const inChatShadow = useInChatShadow();
  const holder = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);
  const runningRef = useRef(running);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | undefined;
    let opened: Terminal | undefined;
    let onWindowResize: (() => void) | undefined;
    let onWindowFocus: (() => void) | undefined;
    let onWindowBlur: (() => void) | undefined;
    let observer: ResizeObserver | undefined;

    void (async () => {
      const [{ Terminal }, { FitAddon }, { Unicode11Addon }, { WebglAddon }] =
        await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
          import("@xterm/addon-unicode11"),
          import("@xterm/addon-webgl"),
          inChatShadow
            ? Promise.resolve()
            : import("@xterm/xterm/css/xterm.css"),
        ]);
      if (cancelled || holder.current === null) {
        return;
      }

      opened = new Terminal({
        scrollback: 5_000,
        disableStdin: !runningRef.current,
        allowProposedApi: true,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: 500,
        fontWeightBold: 700,
        lineHeight: 1,
        theme: THEME,
      });
      const fitAddon = new FitAddon();
      opened.loadAddon(fitAddon);
      opened.loadAddon(new Unicode11Addon());
      opened.unicode.activeVersion = "11";
      opened.open(holder.current);
      opened.attachCustomKeyEventHandler((event) => {
        const shiftEnter =
          event.key === "Enter" &&
          event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey;
        if (!shiftEnter) {
          return true;
        }
        if (event.type === "keydown") {
          event.preventDefault();
          opened?.input(META_ENTER);
        }
        return false;
      });
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        opened.loadAddon(webgl);
      } catch {}
      term.current = opened;
      fit.current = fitAddon;

      const opening = await client.openSocket(path);
      if (cancelled) {
        opening.close();
        return;
      }
      socket = opening;
      const send = (message: object) => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      };
      socket.onmessage = (event) => opened?.write(String(event.data));
      socket.onopen = () =>
        send({ type: "resize", cols: opened!.cols, rows: opened!.rows });
      let reportedFocus: boolean | undefined;
      const reportFocus = () => {
        if (
          !opened?.modes.sendFocusMode ||
          reportedFocus === document.hasFocus()
        ) {
          return;
        }
        reportedFocus = document.hasFocus();
        send({ type: "input", data: reportedFocus ? FOCUS_IN : FOCUS_OUT });
      };
      const redraw = () => {
        if (opened === undefined) {
          return;
        }
        fitAddon.fit();
        opened.refresh(0, opened.rows - 1);
        const { cols, rows } = opened;
        if (runningRef.current && cols > 1) {
          send({ type: "resize", cols: cols - 1, rows });
          send({ type: "resize", cols, rows });
        }
      };
      onWindowFocus = () => {
        reportFocus();
        redraw();
      };
      onWindowBlur = reportFocus;
      window.addEventListener("focus", onWindowFocus);
      window.addEventListener("blur", onWindowBlur);
      opened.onData((data) => {
        if (data === FOCUS_IN || data === FOCUS_OUT) {
          reportFocus();
        } else {
          send({ type: "input", data });
        }
      });
      opened.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));

      onWindowResize = () => fitAddon.fit();
      window.addEventListener("resize", onWindowResize);
      observer = new ResizeObserver(() => fitAddon.fit());
      observer.observe(holder.current);
      fitAddon.fit();
    })();

    return () => {
      cancelled = true;
      if (onWindowResize !== undefined) {
        window.removeEventListener("resize", onWindowResize);
      }
      if (onWindowFocus !== undefined) {
        window.removeEventListener("focus", onWindowFocus);
      }
      if (onWindowBlur !== undefined) {
        window.removeEventListener("blur", onWindowBlur);
      }
      observer?.disconnect();
      socket?.close();
      opened?.dispose();
      term.current = undefined;
      fit.current = undefined;
    };
  }, [client, path, inChatShadow]);

  useEffect(() => {
    if (visible) {
      fit.current?.fit();
    }
  }, [visible]);

  useEffect(() => {
    runningRef.current = running;
    if (term.current !== undefined) {
      term.current.options.disableStdin = !running;
    }
  }, [running]);

  return (
    <div
      ref={holder}
      data-testid={testId ?? `terminal-${name}`}
      className={running ? "terminal" : "terminal dead"}
      style={visible ? undefined : { display: "none" }}
    />
  );
}
