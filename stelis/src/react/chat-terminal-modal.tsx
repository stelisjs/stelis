import { useEffect, useRef } from "react";
import type { ChatLabels } from "./chat.js";
import { describeSession } from "./chat-activity.js";
import type { ChatSession } from "./chat-sessions.js";
import { SessionTerminal } from "./terminal.js";

export function ChatTerminalModal({
  session,
  running,
  waiting,
  labels,
  onClose,
}: {
  session: ChatSession;
  running: boolean;
  waiting: boolean;
  labels: ChatLabels;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="stelis-chat-terminal-modal"
      aria-label={labels.terminal}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <strong>{labels.terminal}</strong>
        <span className="stelis-chat-terminal-session">
          {describeSession(session, labels)} ·{" "}
          {waiting ? labels.waiting : running ? labels.running : labels.exited}
        </span>
        <button
          type="button"
          aria-label={labels.closeTerminal}
          title={labels.closeTerminal}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <details className="stelis-chat-session-details">
        <summary>{labels.sessionDetails}</summary>
        <div>
          {session.workflow ? `${session.workflow} · ${session.workflowId}` : labels.botSession}
        </div>
        <code>{session.taskId}</code>
        {session.cwd ? (
          <div>
            <code>{session.cwd}</code>
          </div>
        ) : null}
        {session.command ? <pre>{session.command}</pre> : null}
      </details>
      <SessionTerminal taskId={session.taskId} running={running} />
    </dialog>
  );
}
