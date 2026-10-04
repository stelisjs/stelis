import {
  BOT_SESSION_TASK_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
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
  // The session that sent a bot message.
  taskId?: string;
}

export interface Session {
  taskId: string;
  running: boolean;
}

export interface ChatState {
  // Unset until the bot's first chat is opened over the API.
  chatId?: string;
  entries: ChatEntry[];
  // The runs that answered this chat, oldest first.
  sessions: Session[];
}

export const initial: ChatState = { entries: [], sessions: [] };

// The widget shows the bot's most recently opened API chat. Everything in that
// chat's story carries its id as correlation, which is how a session and a
// tool's outcome find their way in.
export function chat(state: ChatState, e: Envelope): ChatState {
  if (ChatOpened.is(e)) {
    const { chatId, bot } = e.payload;
    if (bot !== BOT) return state;
    return { chatId, entries: [], sessions: [] };
  }
  if (state.chatId === undefined) return state;

  if (ChatMessageReceived.is(e) && e.payload.chatId === state.chatId) {
    const { messageId, content } = e.payload;
    return append(state, {
      id: messageId,
      from: "user",
      text: content,
      ...(e.payload.attachments ? { attachments: e.payload.attachments } : {}),
      at: e.timestamp.toISOString(),
    });
  }
  if (ChatMessageSent.is(e) && e.payload.chatId === state.chatId) {
    const { messageId, content } = e.payload;
    return append(state, {
      id: messageId,
      from: "bot",
      text: content,
      at: e.timestamp.toISOString(),
      taskId: e.taskId,
      ...(e.payload.notice ? { notice: e.payload.notice } : {}),
    });
  }
  if (
    TaskDispatched.is(e) &&
    e.payload.taskType === BOT_SESSION_TASK_TYPE &&
    e.correlationId === state.chatId
  ) {
    return { ...state, sessions: [...state.sessions, { taskId: e.payload.taskId, running: true }] };
  }
  if (TaskSucceeded.is(e) || TaskFailed.is(e)) {
    const { taskId } = e.payload;
    if (!state.sessions.some((session) => session.taskId === taskId)) return state;
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.taskId === taskId ? { ...session, running: false } : session,
      ),
    };
  }
  if (WorkflowSucceeded.is(e) && e.correlationId === state.chatId) {
    const { name, result } = e.payload;
    const text =
      result === undefined ? `${name} succeeded` : `${name} succeeded: ${JSON.stringify(result)}`;
    return append(state, { id: e.id, from: "system", text, at: e.timestamp.toISOString() });
  }
  if (WorkflowFailed.is(e) && e.correlationId === state.chatId) {
    const { name, reason } = e.payload;
    return append(state, {
      id: e.id,
      from: "system",
      text: `${name} failed: ${reason}`,
      at: e.timestamp.toISOString(),
    });
  }
  return state;
}

function append(state: ChatState, entry: ChatEntry): ChatState {
  return { ...state, entries: [...state.entries, entry] };
}
