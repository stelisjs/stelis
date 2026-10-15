import { Chat, type ChatBot } from "stelisjs/react";
import { BOTS } from "../../../events/schema.ts";
import { useReviewer } from "../store/store.ts";

export function useChatBots(): ChatBot[] {
  const { state, catchingUp } = useReviewer();
  const { latest, running, entries } = state.chats;
  return [
    { bot: BOTS.explain, title: "Explainer" },
    { bot: BOTS.refactor, title: "Refactorer" },
  ].map(({ bot, title }) => {
    const chatId = latest[bot];
    const active = Object.entries(running)
      .filter(([, chat]) => chat === chatId)
      .map(([runId]) => runId);
    return {
      bot,
      title,
      chatId,
      entries: chatId ? (entries[chatId] ?? []) : [],
      catchingUp,
      thinking: active.length > 0,
      terminalRunId: active.at(-1),
    };
  });
}

export function ChatPanel() {
  return (
    <div lang="en">
      <Chat
        bots={useChatBots()}
        emptyMessage="Explain and refactor requests show up here as the bots take them."
      />
    </div>
  );
}
