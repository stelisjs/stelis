import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.js";
import type { ChatLabels } from "./chat.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { SessionTerminal } from "./terminal.js";

export function ChatTerminalModal({
  session,
  running,
  labels,
  onClose,
  returnFocus,
}: {
  session: ChatSession;
  running: boolean;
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
        <DialogTitle className="st:sr-only">{labels.terminal}</DialogTitle>
        <SessionTerminal runId={session.runId} running={running} />
      </DialogContent>
    </Dialog>
  );
}
