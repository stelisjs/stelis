import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  ChatToolFinished,
  ChatToolStarted,
  eventUnion,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type Envelope,
} from "stelisjs/events";
import type {
  ChatBot,
  ChatEntry,
  ChatLabels,
  ChatToolCall,
} from "stelisjs/react";
import type { z } from "zod";
import { ASSISTANT } from "../../events/schema.ts";

export const ChatEvent = eventUnion(
  ChatOpened,
  ChatMessageReceived,
  ChatMessageSent,
  ChatToolStarted,
  ChatToolFinished,
  RunStarted,
  RunSucceeded,
  RunFailed,
);
export type ChatEvent = z.infer<typeof ChatEvent>;

export interface Chat {
  chatId?: string;
  entries: ChatEntry[];
  running: string[];
}

export const noChat: Chat = { entries: [], running: [] };

function finishTools(
  chat: Chat,
  result: Partial<ChatToolCall>,
  callId?: string,
): Chat {
  return {
    ...chat,
    entries: chat.entries.map((entry) =>
      entry.tool?.status === "running" &&
      (callId === undefined || entry.id === callId)
        ? { ...entry, tool: { ...entry.tool, ...result } }
        : entry,
    ),
  };
}

export function reduceChat(
  chat: Chat,
  event: ChatEvent,
  envelope?: Envelope,
): Chat {
  if ("chatId" in event.payload && event.payload.chatId !== chat.chatId) {
    return event.type === "stelis.ChatOpened" && event.payload.bot === ASSISTANT
      ? { chatId: event.payload.chatId, entries: [], running: chat.running }
      : chat;
  }
  const append = (entry: ChatEntry) => ({
    ...chat,
    entries: [...chat.entries, entry],
  });
  switch (event.type) {
    case "stelis.ChatMessageReceived": {
      const { messageId, content, attachments } = event.payload;
      return append({
        id: messageId,
        from: "user",
        text: content,
        attachments,
      });
    }
    case "stelis.ChatMessageSent": {
      const { messageId, content, notice } = event.payload;
      return append({
        id: messageId,
        from: "bot",
        text: content,
        notice,
        runId: envelope?.runId,
      });
    }
    case "stelis.ChatToolStarted": {
      const { callId, tool, summary, input } = event.payload;
      return append({
        id: callId,
        from: "tool",
        text: summary,
        tool: { name: tool, status: "running", input },
      });
    }
    case "stelis.ChatToolFinished": {
      const { callId, output, error } = event.payload;
      return finishTools(
        chat,
        error === undefined
          ? { status: "done", output }
          : { status: "failed", output: error },
        callId,
      );
    }
    case "stelis.RunStarted": {
      const { runType, runId, tags } = event.payload;
      return runType === BOT_SESSION_RUN_TYPE && tags["chatId"] === chat.chatId
        ? { ...chat, running: [...chat.running, runId] }
        : chat;
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId } = event.payload;
      if (!chat.running.includes(runId)) {
        return chat;
      }
      const ended = finishTools(
        { ...chat, running: chat.running.filter((id) => id !== runId) },
        { status: "done" },
      );
      return event.type === "stelis.RunFailed"
        ? {
            ...ended,
            entries: [
              ...ended.entries,
              {
                id: `${runId}:failed`,
                from: "system",
                text: "",
                status: "failed",
              },
            ],
          }
        : ended;
    }
    default:
      return chat;
  }
}

export function assistantBot(chat: Chat): Omit<ChatBot, "catchingUp"> {
  return {
    bot: ASSISTANT,
    title: "Asistent",
    chatId: chat.chatId,
    entries: chat.entries,
    thinking: chat.running.length > 0,
    terminalRunId: chat.running.at(-1),
  };
}

export const CHAT_LABELS: Partial<ChatLabels> = {
  chat: "Razgovor",
  settings: "Postavke",
  editBot: "Postavke",
  bots: "Asistenti",
  searchBots: "Pretraži asistente",
  noBots: "Nema asistenata.",
  noMatches: "Nema rezultata.",
  loading: "učitavanje…",
  thinking: "razmišlja…",
  idle: "spreman",
  failed: "Asistent nije uspio dovršiti. Pošaljite poruku za novi pokušaj.",
  close: "zatvori razgovor",
  open: "otvori razgovor",
  unread: "nepročitano",
  awaitingReply: "Čeka vaš odgovor",
  queued: "na čekanju dok asistent ne završi",
  interrupt: "prekini",
  toolRunning: "u tijeku",
  toolDone: "gotovo",
  toolFailed: "neuspjelo",
  toolInput: "Ulaz",
  toolOutput: "Izlaz",
  message: "Poruka asistentu…",
  send: "pošalji",
  addToMessage: "Dodaj u poruku",
  attachFiles: "Priloži datoteku",
  removeFile: "Ukloni datoteku",
  viewImage: "Prikaži sliku",
  closeImage: "Zatvori sliku",
  back: "Natrag",
};
