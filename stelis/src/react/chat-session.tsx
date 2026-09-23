import { useEffect, useId, useRef, useState } from "react";
import type { ChatLabels } from "./chat.js";
import type { ChatSession } from "./chat-sessions.js";
import { useStelisClient } from "./provider.js";

export interface Run {
  taskId: string;
  status: "running" | "exited";
  reopenable?: boolean;
}

const none: ReadonlyMap<string, Run> = new Map();

export function describeSession(session: ChatSession, labels: ChatLabels): string {
  return `${session.workflow ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
}

export function TerminalIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3m6 0h4" />
    </svg>
  );
}

/** The runs the server holds, polled every second while `enabled`. */
export function useRuns(enabled: boolean): ReadonlyMap<string, Run> {
  const client = useStelisClient();
  const [runs, setRuns] = useState(none);
  useEffect(() => {
    setRuns(none);
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/runs`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Could not list terminals: ${response.status}`);
        const snapshot = (await response.json()) as { runs: Run[] };
        if (!controller.signal.aborted) {
          setRuns(new Map(snapshot.runs.map((run) => [run.taskId, run])));
        }
      } catch {
        if (!controller.signal.aborted) setRuns(none);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, enabled]);
  return runs;
}

export function SessionMenu({
  live,
  reopenable,
  labels,
  onAttach,
  onReopen,
}: {
  live: boolean;
  reopenable: boolean;
  labels: ChatLabels;
  onAttach(): void;
  onReopen(): void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [open]);
  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <div
      className="stelis-chat-session-menu"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={labels.sessionOptions}
        title={labels.sessionOptions}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open ? (
        <div ref={menu} id={id} role="menu" aria-label={labels.sessionOptions}>
          <button type="button" role="menuitem" disabled={!live} onClick={choose(onAttach)}>
            {labels.attachSession}
          </button>
          {!live && reopenable ? (
            <button type="button" role="menuitem" onClick={choose(onReopen)}>
              {labels.reopenSession}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
