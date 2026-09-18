import { Chat as ChatUI } from "stelisjs/react";
import type { Copy } from "./i18n.ts";
import "stelisjs/react/chat.css";

// The widget's labels are the interface copy, with the handful whose name
// differs mapped across.
const chatLabels = (copy: Copy) => ({
  ...copy,
  back: copy.backToBots,
  noMatches: copy.noMatchingBots,
  idle: copy.ready,
  open: copy.bots,
  closeTerminal: copy.close,
  running: copy.sessionRunning,
  exited: copy.sessionExited,
  waiting: copy.sessionWaiting,
  sessionRunning: copy.oneSessionRunning,
  sessionWaiting: copy.oneSessionWaiting,
  sessionFinished: copy.oneSessionFinished,
});

export function Chat({
  copy,
  open,
  onOpenChange,
  recipeTitle = "",
}: {
  copy: Copy;
  recipeTitle?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  return (
    <ChatUI
      dynamicBots
      emptyMessage={copy.assistantHelp}
      sendError={copy.sendFailed}
      suggestions={
        recipeTitle
          ? [
              { label: copy.edit, content: `${copy.editPrompt} ${recipeTitle}\n` },
              { label: copy.check, content: `${copy.scanPrompt} ${recipeTitle}` },
            ]
          : []
      }
      labels={chatLabels(copy)}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
