import { Chat, type ChatBot } from "stelisjs/react";
import { BOTS } from "../../../events/schema.ts";
import type { State } from "../store/state.ts";
import { useCatchingUp, useStore } from "../store/store.ts";

export function chatBots(state: State): Omit<ChatBot, "catchingUp">[] {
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
      thinking: active.length > 0,
      terminalRunId: active.at(-1),
    };
  });
}

export function ChatPanel() {
  const catchingUp = useCatchingUp();
  const bots = useStore(chatBots).map((bot) => ({ ...bot, catchingUp }));
  return (
    <div lang="en">
      <Chat
        bots={bots}
        emptyMessage="Explain and refactor requests show up here as the bots take them."
      />
    </div>
  );
}
