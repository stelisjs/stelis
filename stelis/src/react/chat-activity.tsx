import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatLabels } from "./chat.js";
import { useStelisClient } from "./provider.js";
import { useChatSessions, type ChatSession } from "./chat-sessions.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";

interface Run {
  taskId: string;
  status: "running" | "exited";
  uptimeMs?: number;
}

export function describeSession(session: ChatSession, labels: ChatLabels): string {
  return `${session.workflow ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
}

const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "always" });

function timeAgo(timestamp: number | undefined, now: number): string {
  if (timestamp === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1_000));
  const [value, unit] =
    seconds < 60
      ? ([seconds, "second"] as const)
      : seconds < 3_600
        ? ([Math.floor(seconds / 60), "minute"] as const)
        : seconds < 86_400
          ? ([Math.floor(seconds / 3_600), "hour"] as const)
          : ([Math.floor(seconds / 86_400), "day"] as const);
  return ` ${relativeTime.format(-value, unit)}`;
}

function TerminalIcon() {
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

export function ChatActivity({
  chatId,
  waitingTaskIds,
  taskId,
  onWatch,
  labels,
}: {
  chatId?: string;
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
    if (continued >= 0) conversations[continued] = session;
    else conversations.push(session);
    return conversations;
  }, []);
  const [now, setNow] = useState(Date.now);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [watching, setWatching] = useState<ChatSession>();
  const polling =
    sessions.length > 0 ||
    (taskId !== undefined && onWatch === undefined) ||
    watching !== undefined;

  useEffect(() => {
    setRuns([]);
    setLoadFailed(false);
    if (!polling) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/runs`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Could not list terminals: ${response.status}`);
        const snapshot = (await response.json()) as { runs: Run[] };
        if (!controller.signal.aborted) {
          setNow(Date.now());
          setRuns(snapshot.runs);
          setLoadFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setRuns([]);
          setLoadFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, polling, taskId]);

  const candidates: ChatSession[] =
    taskId !== undefined && !sessions.some((session) => session.taskId === taskId)
      ? [...sessions, { taskId }]
      : sessions;
  const runByTaskId = new Map(runs.map((run) => [run.taskId, run]));
  const available = candidates
    .flatMap((session) => {
      const run = runByTaskId.get(session.taskId);
      if (!run) return [];
      return [
        {
          ...session,
          startedAt:
            session.startedAt ?? (run.uptimeMs === undefined ? undefined : now - run.uptimeMs),
        },
      ];
    })
    .reverse()
    .sort((a, b) => (b.startedAt ?? now) - (a.startedAt ?? now));
  const runningIds = new Set(
    runs.filter((run) => run.status === "running").map((run) => run.taskId),
  );
  const isWaiting = (id: string) => runningIds.has(id) && waitingTaskIds.has(id);
  return (
    <aside className="stelis-chat-session-sidebar" aria-label={labels.sessions}>
      <ChatResizeHandle side="sessions" label={labels.resizeSessions} />
      <header className="stelis-chat-header">
        <strong>{labels.sessions}</strong>
        {onWatch ? (
          <button
            type="button"
            title={labels.terminal}
            aria-label={labels.terminal}
            aria-haspopup="dialog"
            onClick={onWatch}
          >
            <TerminalIcon />
          </button>
        ) : null}
      </header>
      {loadFailed ? (
        <p className="stelis-chat-error" role="alert">
          {labels.sessionsUnavailable}
        </p>
      ) : null}
      <div className="stelis-chat-session-list">
        {available.length === 0 ? (
          <p className="stelis-chat-session-empty">{labels.noSessions}</p>
        ) : (
          <ul className="stelis-chat-sessions">
            {available.map((session) => {
              const live = runningIds.has(session.taskId);
              const status = live ? labels.sessionStarted : labels.sessionCompleted;
              const elapsed = timeAgo(live ? session.startedAt : session.completedAt, now);
              const description = `${status}${elapsed}`;
              return (
                <li key={session.taskId}>
                  <button
                    type="button"
                    className={live ? "running" : undefined}
                    aria-label={description}
                    aria-haspopup="dialog"
                    onClick={() => setWatching(session)}
                  >
                    <TerminalIcon />
                    <span>
                      <span className="stelis-chat-session-label">
                        <strong>{status}</strong>
                        {elapsed}
                      </span>
                      {session.command ? (
                        <code title={session.command}>{session.command}</code>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {watching !== undefined
        ? createPortal(
            <ChatTerminalModal
              session={available.find((session) => session.taskId === watching.taskId) ?? watching}
              running={runningIds.has(watching.taskId)}
              waiting={isWaiting(watching.taskId)}
              labels={labels}
              onClose={() => setWatching(undefined)}
            />,
            document.body,
          )
        : null}
    </aside>
  );
}
