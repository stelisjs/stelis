import {
  BOT_SESSION_RUN_TYPE,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelToolFinished,
  ChannelToolStarted,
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
  ChannelOpened,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelToolStarted,
  ChannelToolFinished,
  RunStarted,
  RunSucceeded,
  RunFailed,
);
export type ChatEvent = z.infer<typeof ChatEvent>;

export interface Chat {
  channelId?: string;
  entries: ChatEntry[];
  running: string[];
  threadRuns: Record<string, string>;
}

export const noChat: Chat = { entries: [], running: [], threadRuns: {} };

function finishTools(
  chat: Chat,
  result: Partial<ChatToolCall>,
  match: { callId: string } | { threadId: string | undefined },
): Chat {
  return {
    ...chat,
    entries: chat.entries.map((entry) =>
      entry.tool?.status === "running" &&
      ("callId" in match
        ? entry.id === match.callId
        : entry.threadId === match.threadId)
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
  if (
    "channelId" in event.payload &&
    event.payload.channelId !== chat.channelId
  ) {
    return event.type === "stelis.ChannelOpened" &&
      event.payload.bots.some(({ bot }) => bot === ASSISTANT)
      ? {
          channelId: event.payload.channelId,
          entries: [],
          running: chat.running,
          threadRuns: chat.threadRuns,
        }
      : chat;
  }
  const append = (entry: ChatEntry) => ({
    ...chat,
    entries: [...chat.entries, entry],
  });
  switch (event.type) {
    case "stelis.ChannelMessageReceived": {
      const { messageId, threadId, content, attachments } = event.payload;
      return append({
        id: messageId,
        from: "user",
        text: content,
        attachments,
        threadId,
      });
    }
    case "stelis.ChannelMessageSent": {
      const { messageId, threadId, content, notice } = event.payload;
      return append({
        id: messageId,
        from: "bot",
        text: content,
        notice,
        runId: envelope?.runId,
        threadId,
      });
    }
    case "stelis.ChannelToolStarted": {
      const { callId, threadId, tool, summary, input } = event.payload;
      return append({
        id: callId,
        from: "tool",
        text: summary,
        tool: { name: tool, status: "running", input },
        threadId,
      });
    }
    case "stelis.ChannelToolFinished": {
      const { callId, output, error } = event.payload;
      return finishTools(
        chat,
        error === undefined
          ? { status: "done", output }
          : { status: "failed", output: error },
        { callId },
      );
    }
    case "stelis.RunStarted": {
      const { runType, runId, tags } = event.payload;
      if (
        runType !== BOT_SESSION_RUN_TYPE ||
        tags["channelId"] !== chat.channelId
      ) {
        return chat;
      }
      const threadId = tags["threadId"];
      return {
        ...chat,
        running: [...chat.running, runId],
        threadRuns:
          typeof threadId === "string"
            ? { ...chat.threadRuns, [runId]: threadId }
            : chat.threadRuns,
      };
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId } = event.payload;
      if (!chat.running.includes(runId)) {
        return chat;
      }
      const { [runId]: threadId, ...threadRuns } = chat.threadRuns;
      const ended = finishTools(
        {
          ...chat,
          running: chat.running.filter((id) => id !== runId),
          threadRuns,
        },
        { status: "done" },
        { threadId },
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
                threadId,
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
  const main = chat.running.filter(
    (runId) => chat.threadRuns[runId] === undefined,
  );
  return {
    bot: ASSISTANT,
    title: "Asistent",
    channelId: chat.channelId,
    entries: chat.entries,
    thinking: main.length > 0,
    terminalRunId: main.at(-1),
    threadRuns: Object.fromEntries(
      Object.entries(chat.threadRuns).map(([runId, threadId]) => [
        threadId,
        runId,
      ]),
    ),
  };
}

export const CHAT_LABELS: Partial<ChatLabels> = {
  chat: "Razgovor",
  settings: "Postavke",
  editBot: "Postavke",
  bots: "Asistenti",
  channels: "Kanali",
  directMessages: "Izravne poruke",
  channelBots: "Asistenti u kanalu",
  channelMessage: "Poruka u {channel}…",
  emptyChannel: "U ovom kanalu još nema poruka.",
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
  queued: "na čekanju dok asistent ne završi",
  interrupt: "prekini",
  toolRunning: "Pokreće {tool}",
  toolDone: "Pokrenuo {tool}",
  toolFailed: "Nije uspio pokrenuti {tool}",
  oneToolRunning: "Pokreće 1 alat",
  oneToolRan: "Pokrenuo 1 alat",
  toolsRunning: "Pokreće alate: {count}",
  toolsRan: "Pokrenuo alate: {count}",
  stepRunning: "Pokreće {step}",
  stepRan: "Pokrenuo {step}",
  stepFailed: "Neuspjelo: {error}",
  stepSession: "sesiju {session}",
  stepUnnamedSession: "sesiju",
  message: "Poruka asistentu…",
  send: "pošalji",
  addToMessage: "Dodaj u poruku",
  attachFiles: "Priloži datoteku",
  removeFile: "Ukloni datoteku",
  viewImage: "Prikaži sliku",
  closeImage: "Zatvori sliku",
  back: "Natrag",
  thread: "Nit",
  closeThread: "zatvori nit",
  replyInThread: "Odgovori u niti",
  copyMessage: "Kopiraj",
  copied: "Kopirano",
  copyFailed: "Kopiranje nije uspjelo",
  reply: "odgovor",
  replies: "odgovora",
  threadMessage: "Odgovor…",
};
