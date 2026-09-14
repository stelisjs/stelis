import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatLabels } from "./chat.js";
import { useStelisClient } from "./provider.js";
import { useChatSessions, type ChatSession } from "./chat-sessions.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";

interface Run {
  taskId: string;
  status: "running" | "exited";
}

export function describeSession(session: ChatSession, labels: ChatLabels): string {
  return `${session.workflow ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
}

function TerminalIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="m7 9 3 3-3 3m6 0h4" />
  </svg>;
}

export function ChatActivity({ chatId, thinking, waitingTaskIds, taskId, onWatch, labels }: {
  chatId?: string;
  thinking: boolean;
  waitingTaskIds: ReadonlySet<string>;
  taskId?: string;
  onWatch?(): void;
  labels: ChatLabels;
}) {
  const client = useStelisClient();
  const sessions = useChatSessions(chatId).reduce<ChatSession[]>((conversations, session) => {
    let continued = -1;
    if (session.reopen) {
      for (let i = conversations.length - 1; i >= 0 && continued < 0; i--) {
        if (conversations[i]!.workflowId === undefined) continued = i;
      }
    }
    if (continued >= 0) conversations[continued] = session; else conversations.push(session);
    return conversations;
  }, []);
  const [runs, setRuns] = useState<Run[]>([]);
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (expanded) list.current?.scrollIntoView?.({ block: "nearest" });
  }, [expanded]);
  const [watching, setWatching] = useState<ChatSession>();
  const polling = sessions.length > 0 || (taskId !== undefined && onWatch === undefined) || watching !== undefined;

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

  const candidates = taskId !== undefined && !sessions.some(session => session.taskId === taskId)
    ? [...sessions, { taskId }] : sessions;
  const available = candidates.filter(session => runs.some(run => run.taskId === session.taskId));
  const runningIds = new Set(runs.filter(run => run.status === "running").map(run => run.taskId));
  const isWaiting = (id: string) => runningIds.has(id) && waitingTaskIds.has(id);
  const waiting = available.filter(session => isWaiting(session.taskId)).length;
  const running = available.filter(session => runningIds.has(session.taskId)).length - waiting;
  const summary = [
    running > 0 ? `${running} ${running === 1 ? labels.sessionRunning : labels.sessionsRunning}` : undefined,
    waiting > 0 ? `${waiting} ${waiting === 1 ? labels.sessionWaiting : labels.sessionsWaiting}` : undefined,
  ].filter(Boolean).join(" · ") || `${available.length} ${available.length === 1 ? labels.sessionFinished : labels.sessionsFinished}`;
  const listed = onWatch === undefined && available.length > 0;
  return <>
    {thinking || onWatch || listed ? <div className="stelis-chat-activity">
      {thinking ? <div className="stelis-chat-bubble bot stelis-chat-typing" aria-label={labels.thinking}>
        <span /><span /><span />
      </div> : null}
      {onWatch ? <button type="button" className="stelis-chat-sessions-toggle"
        title={labels.terminal} aria-label={labels.terminal} aria-haspopup="dialog" onClick={onWatch}>
        <TerminalIcon />
      </button> : listed ? <button type="button" className="stelis-chat-sessions-toggle"
        aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
        {summary}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d={expanded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
        </svg>
      </button> : null}
    </div> : null}
    {listed && expanded ? <ul ref={list} className="stelis-chat-sessions" aria-label={labels.session}>
      {available.map(session => {
        const live = runningIds.has(session.taskId);
        return <li key={session.taskId}>
          <button type="button" className={live ? "running" : undefined} aria-haspopup="dialog"
            onClick={() => setWatching(session)}>
            <TerminalIcon />
            <span>
              <strong>{describeSession(session, labels)} · {isWaiting(session.taskId) ? labels.waiting : live ? labels.running : labels.exited}</strong>
              {session.command ? <code>{session.command}</code> : null}
            </span>
          </button>
        </li>;
      })}
    </ul> : null}
    {watching !== undefined ? createPortal(<ChatTerminalModal
      session={available.find(session => session.taskId === watching.taskId) ?? watching}
      running={runningIds.has(watching.taskId)}
      waiting={isWaiting(watching.taskId)}
      labels={labels} onClose={() => setWatching(undefined)} />, document.body) : null}
  </>;
}
