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
}

export function describeSession(session: ChatSession, labels: ChatLabels): string {
  return `${session.workflow ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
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

  const candidates =
    taskId !== undefined && !sessions.some((session) => session.taskId === taskId)
      ? [...sessions, { taskId }]
      : sessions;
  const available = candidates.filter((session) =>
    runs.some((run) => run.taskId === session.taskId),
  );
  const runningIds = new Set(
    runs.filter((run) => run.status === "running").map((run) => run.taskId),
  );
  const isWaiting = (id: string) => runningIds.has(id) && waitingTaskIds.has(id);
  const groups = [
    {
      label: labels.inProgress,
      sessions: available.filter((session) => runningIds.has(session.taskId)),
    },
    {
      label: labels.completed,
      sessions: available.filter((session) => !runningIds.has(session.taskId)),
    },
  ];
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
      <div className="stelis-chat-session-groups">
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h3>
              {group.label}
              <span>{group.sessions.length}</span>
            </h3>
            {group.sessions.length === 0 ? (
              <p className="stelis-chat-session-empty">{labels.noSessions}</p>
            ) : (
              <ul className="stelis-chat-sessions">
                {group.sessions.map((session) => {
                  const live = runningIds.has(session.taskId);
                  const description = `${describeSession(session, labels)} · ${isWaiting(session.taskId) ? labels.waiting : live ? labels.running : labels.exited}`;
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
                          <strong>{description}</strong>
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
          </section>
        ))}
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
