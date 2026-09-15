import { Chat as ChatUI, useProjection } from "stelisjs/react";
import { BOT, chat, initial } from "./chat.ts";
import "stelisjs/react/chat.css";

interface ChatProps {
  hasTerminal(taskId: string): boolean;
  onWatch(taskId: string): void;
}

export function Chat({ hasTerminal, onWatch }: ChatProps) {
  const { state, catchingUp } = useProjection(chat, initial);
  const session = state.sessions.at(-1);
  return (
    <ChatUI
      bot={BOT}
      chatId={state.chatId}
      entries={state.entries}
      catchingUp={catchingUp}
      thinking={session?.running}
      emptyMessage="Ask about the notes, or ask for a summary."
      readStoragePrefix="notes.chat.read"
      onWatch={session && hasTerminal(session.taskId) ? () => onWatch(session.taskId) : undefined}
    />
  );
}
