import { z } from "zod";
import { uiEvent } from "../../eventsourcing/definitions/event.js";
import { eventUnion } from "../../eventsourcing/definitions/event-union.js";
import { defineUiHandler } from "../../eventsourcing/definitions/ui-handler.js";
import type { StoreSpec } from "../../eventsourcing/services/ui-store.js";
import { ChatView, CloseChat, ShowChat } from "../commands/stelis-commands.js";

export type ChatScreen = ChatView["screen"];
export type SettingsSection = "plugins" | "sessionTypes";

export interface ChatState {
  open: boolean;
  screen: ChatScreen;
  chat: { bot?: string; channel?: string; settings: boolean; newBot: boolean };
  settings: { section: SettingsSection; plugin?: string; sessionType?: string };
}

const ChatShown = uiEvent("stelis.ChatShown", ChatView);
const ChatClosed = uiEvent("stelis.ChatClosed", z.object({}));
const ChatEvent = eventUnion(ChatShown, ChatClosed);

const initial: ChatState = {
  open: false,
  screen: "chat",
  chat: { settings: false, newBot: false },
  settings: { section: "plugins" },
};

function reduce(state: ChatState, event: z.infer<typeof ChatEvent>): ChatState {
  if (event.type === "stelis.ChatClosed") {
    return initial;
  }
  const view = event.payload;
  const shown = { ...state, open: true, screen: view.screen };
  if (view.screen === "chat") {
    const newBot = view.newBot === true;
    const bot = newBot ? undefined : view.bot;
    const channel = newBot ? undefined : view.channel;
    return {
      ...shown,
      chat: {
        bot,
        channel,
        settings: bot !== undefined && view.settings === true,
        newBot,
      },
    };
  }
  if (view.screen === "settings") {
    const section = view.sessionType
      ? "sessionTypes"
      : view.plugin
        ? "plugins"
        : view.section;
    return {
      ...shown,
      settings:
        section === "sessionTypes"
          ? { section, sessionType: view.sessionType }
          : { section: "plugins", plugin: view.plugin },
    };
  }
  return shown;
}

const commands = { ShowChat, CloseChat };

export const chatNavigation: StoreSpec<
  ChatState,
  z.infer<typeof ChatEvent>,
  typeof commands
> = {
  commands,
  handlers: [
    defineUiHandler({
      trigger: ShowChat,
      handler: async ({ payload }, { emit }) => emit(ChatShown.create(payload)),
    }),
    defineUiHandler({
      trigger: CloseChat,
      handler: async (_, { emit }) => emit(ChatClosed.create({})),
    }),
  ],
  events: ChatEvent,
  initial,
  reduce,
};
