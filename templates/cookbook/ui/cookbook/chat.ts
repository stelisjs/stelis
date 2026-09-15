import {
  ChatOpened,
  ChatMessageReceived,
  ChatMessageSent,
  TaskDispatched,
  TaskSucceeded,
  TaskFailed,
  WorkflowFailed,
  WorkflowSucceeded,
  BOT_SESSION_TASK_TYPE,
  type Envelope,
} from "stelisjs/react";
import { botConfig, templateBotConfig } from "../../bots/config.ts";

export const BOT = botConfig.name;
export interface Entry {
  id: string;
  from: "user" | "bot" | "system";
  text: string;
  status?: "failed" | "toolFailed" | "saved";
}
export interface Conversation {
  chatId?: string;
  entries: Entry[];
  running: string[];
}
export const initialChat: Conversation = { entries: [], running: [] };

export function chat(state: Conversation, event: Envelope): Conversation {
  return botChat(BOT, state, event);
}

export function templateChat(state: Conversation, event: Envelope): Conversation {
  return botChat(templateBotConfig.name, state, event);
}

function botChat(bot: string, state: Conversation, event: Envelope): Conversation {
  if (ChatOpened.is(event)) {
    // The book keeps its first API conversation, both live and on replay.
    if (state.chatId || event.payload.bot !== bot || event.payload.channel.kind !== "api")
      return state;
    return { chatId: event.payload.chatId, entries: [], running: [] };
  }
  if (!state.chatId) return state;
  const append = (entry: Entry) => ({ ...state, entries: [...state.entries, entry] });
  if (
    (ChatMessageReceived.is(event) || ChatMessageSent.is(event)) &&
    event.payload.chatId === state.chatId
  ) {
    return append({
      id: event.payload.messageId,
      from: ChatMessageReceived.is(event) ? "user" : "bot",
      text: event.payload.content,
    });
  }
  if (
    TaskDispatched.is(event) &&
    event.payload.taskType === BOT_SESSION_TASK_TYPE &&
    event.correlationId === state.chatId
  ) {
    return { ...state, running: [...state.running, event.payload.taskId] };
  }
  if (
    (TaskSucceeded.is(event) || TaskFailed.is(event)) &&
    state.running.includes(event.payload.taskId)
  ) {
    return {
      ...state,
      running: state.running.filter((id) => id !== event.payload.taskId),
      entries: TaskFailed.is(event)
        ? [...state.entries, { id: event.id, from: "system", text: "", status: "failed" }]
        : state.entries,
    };
  }
  if (event.correlationId === state.chatId && WorkflowFailed.is(event)) {
    return append({
      id: event.id,
      from: "system",
      text: event.payload.reason,
      status: "toolFailed",
    });
  }
  if (
    event.correlationId === state.chatId &&
    WorkflowSucceeded.is(event) &&
    ["addRecipe", "editRecipe", "updatePantry", "scanRecipe"].includes(event.payload.name)
  ) {
    return append({ id: event.id, from: "system", text: "", status: "saved" });
  }
  return state;
}
