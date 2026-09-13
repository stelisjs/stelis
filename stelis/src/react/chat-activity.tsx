import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatLabels } from "./chat.js";
import { useStelisClient } from "./provider.js";
import { SessionTerminal } from "./terminal.js";

interface Run {
  taskId: string;
  status: "running" | "exited";
}

export function ChatActivity({ thinking, taskId, onWatch, labels }: {
  thinking: boolean;
  taskId?: string;
  onWatch?(): void;
  labels: ChatLabels;
}) {
  const client = useStelisClient();
  const [runs, setRuns] = useState<Run[]>([]);
  const [watching, setWatching] = useState<string>();
  const polling = (thinking && taskId !== undefined && onWatch === undefined) || watching !== undefined;

  useEffect(() => {
    setRuns([]);
    if (!polling) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/runs`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Could not list terminals: ${response.status}`);
        const snapshot = await response.json() as { runs: Run[] };
        if (!controller.signal.aborted) setRuns(snapshot.runs);
      } catch {
        if (!controller.signal.aborted) setRuns([]);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [client, polling, taskId]);

  const available = runs.some(run => run.taskId === taskId);
  const watch = onWatch ?? (available ? () => setWatching(taskId) : undefined);
  return <>
    {thinking ? <div className="stelis-chat-activity">
      <div className="stelis-chat-bubble bot stelis-chat-typing" aria-label={labels.thinking}>
        <span /><span /><span />
      </div>
      {watch ? <button type="button" className="stelis-chat-terminal-button"
        title={labels.terminal} aria-label={labels.terminal} aria-haspopup="dialog" onClick={watch}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="m7 9 3 3-3 3m6 0h4" />
        </svg>
      </button> : null}
    </div> : null}
    {watching !== undefined ? createPortal(<TerminalModal taskId={watching}
      running={runs.some(run => run.taskId === watching && run.status === "running")}
      labels={labels} onClose={() => setWatching(undefined)} />, document.body) : null}
  </>;
}

function TerminalModal({ taskId, running, labels, onClose }: {
  taskId: string; running: boolean; labels: ChatLabels; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="stelis-chat-terminal-modal" aria-label={labels.terminal}
    onCancel={onClose} onKeyDown={event => event.stopPropagation()}>
    <header>
      <strong>{labels.terminal}</strong>
      <button type="button" aria-label={labels.closeTerminal} title={labels.closeTerminal} onClick={onClose}>×</button>
    </header>
    <SessionTerminal taskId={taskId} running={running} />
  </dialog>;
}
