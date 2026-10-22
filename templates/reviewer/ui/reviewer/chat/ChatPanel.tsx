import { Chat, type ChatBot } from "stelisjs/react";
import { BOT, DEBUGGER_BOT, GUIDE_BOT } from "../../../events/schema.ts";
import type { State } from "../store/state.ts";
import { useCatchingUp, useStore } from "../store/store.ts";

export function chatBots(state: State): Omit<ChatBot, "catchingUp">[] {
  const { latest, running, entries } = state.chats;
  const bots = [
    { bot: BOT, title: "Agent" },
    { bot: GUIDE_BOT, title: "Guide" },
    { bot: DEBUGGER_BOT, title: "Debugger" },
  ];
  return bots.map(({ bot, title }) => {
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
      <Chat bots={bots} emptyMessage="Questions show up here as the agent takes them." />
    </div>
  );
}
