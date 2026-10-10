import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  RunStarted,
  RunFailed,
  RunSucceeded,
  WorkflowFailed,
  WorkflowSucceeded,
  type Envelope,
  type Attachment,
} from "stelisjs/react";

export const BOT = "notes";

export interface ChatEntry {
  id: string;
  from: "user" | "bot" | "system";
  text: string;
  notice?: "session-finished";
  attachments?: Attachment[];
  at: string;
  runId?: string;
}

export interface Session {
  runId: string;
  running: boolean;
}

export interface ChatState {
  chatId?: string;
  entries: ChatEntry[];
  sessions: Session[];
}

export const initial: ChatState = { entries: [], sessions: [] };

export function chat(state: ChatState, e: Envelope): ChatState {
  if (ChatOpened.is(e)) {
    const { chatId, bot } = e.payload;
    if (bot !== BOT) return state;
    return { chatId, entries: [], sessions: [] };
  }
  if (state.chatId === undefined) return state;
  const entry = chatEntry(e, state.chatId);
  if (entry !== undefined) return append(state, entry);
  return trackSessions(state, e);
}

function chatEntry(e: Envelope, chatId: string): ChatEntry | undefined {
  if (ChatMessageReceived.is(e) && e.payload.chatId === chatId) {
    const { messageId, content } = e.payload;
    return {
      id: messageId,
      from: "user",
      text: content,
      ...(e.payload.attachments ? { attachments: e.payload.attachments } : {}),
      at: e.timestamp.toISOString(),
    };
  }
  if (ChatMessageSent.is(e) && e.payload.chatId === chatId) {
    const { messageId, content } = e.payload;
    return {
      id: messageId,
      from: "bot",
      text: content,
      at: e.timestamp.toISOString(),
      runId: e.runId,
      ...(e.payload.notice ? { notice: e.payload.notice } : {}),
    };
  }
  if (WorkflowSucceeded.is(e) && e.correlationId === chatId) {
    const { name, result } = e.payload;
    const text =
      result === undefined ? `${name} succeeded` : `${name} succeeded: ${JSON.stringify(result)}`;
    return { id: e.id, from: "system", text, at: e.timestamp.toISOString() };
  }
  if (WorkflowFailed.is(e) && e.correlationId === chatId) {
    const { name, reason } = e.payload;
    return {
      id: e.id,
      from: "system",
      text: `${name} failed: ${reason}`,
      at: e.timestamp.toISOString(),
    };
  }
  return undefined;
}

function trackSessions(state: ChatState, e: Envelope): ChatState {
  if (
    RunStarted.is(e) &&
    e.payload.runType === BOT_SESSION_RUN_TYPE &&
    e.correlationId === state.chatId
  ) {
    return { ...state, sessions: [...state.sessions, { runId: e.payload.runId, running: true }] };
  }
  if (RunSucceeded.is(e) || RunFailed.is(e)) {
    const { runId } = e.payload;
    if (!state.sessions.some((session) => session.runId === runId)) return state;
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.runId === runId ? { ...session, running: false } : session,
      ),
    };
  }
  return state;
}

function append(state: ChatState, entry: ChatEntry): ChatState {
  return { ...state, entries: [...state.entries, entry] };
}
