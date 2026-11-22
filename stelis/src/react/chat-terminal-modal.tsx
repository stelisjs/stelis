import { Button } from "./ui/button.js";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.js";
import type { ChatLabels } from "./chat.js";
import { describeSession } from "./chat-session.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { SessionTerminal } from "./terminal.js";

export function ChatTerminalModal({
  session,
  running,
  waiting,
  labels,
  onClose,
  returnFocus,
}: {
  session: ChatSession;
  running: boolean;
  waiting: boolean;
  labels: ChatLabels;
  onClose(): void;
  returnFocus: HTMLElement | null;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="stelis-chat-terminal-modal"
        finalFocus={() => {
          if (!returnFocus?.isConnected) {
            return;
          }
          return returnFocus.matches(":disabled")
            ? returnFocus
                .closest(".stelis-chat-panel")
                ?.querySelector<HTMLElement>("textarea")
            : returnFocus;
        }}
      >
        <header>
          <DialogTitle>{labels.terminal}</DialogTitle>
          <span className="stelis-chat-terminal-session">
            {describeSession(session, labels)} ·{" "}
            {waiting
              ? labels.waiting
              : running
                ? labels.running
                : labels.exited}
          </span>
          <Button
            variant="ghost"
            type="button"
            aria-label={labels.closeTerminal}
            title={labels.closeTerminal}
            onClick={onClose}
          >
            ×
          </Button>
        </header>
        <details className="stelis-chat-session-details">
          <summary>{labels.sessionDetails}</summary>
          <div>
            {session.handler
              ? `${session.handler} · ${session.commandId}`
              : labels.botSession}
          </div>
          <code>{session.runId}</code>
          {session.cwd ? (
            <div>
              <code>{session.cwd}</code>
            </div>
          ) : null}
          {session.command ? <pre>{session.command}</pre> : null}
        </details>
        <SessionTerminal runId={session.runId} running={running} />
      </DialogContent>
    </Dialog>
  );
}
