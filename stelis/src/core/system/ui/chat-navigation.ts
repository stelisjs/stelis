import { z } from "zod";
import { uiEvent } from "../../eventsourcing/definitions/event.js";
import { eventUnion } from "../../eventsourcing/definitions/event-union.js";
import { defineUiHandler } from "../../eventsourcing/definitions/ui-handler.js";
import type { StoreSpec } from "../../eventsourcing/services/ui-store.js";
import {
  ChatPlace,
  ChatView,
  CloseChat,
  CloseChatWindow,
  MinimizeChatWindow,
  OpenChatWindow,
  ShowChat,
} from "../commands/stelis-commands.js";

export type ChatScreen = ChatView["screen"];
export type SettingsSection = "plugins" | "sessionTypes";

export interface ChatWindow extends ChatPlace {
  minimized: boolean;
}

export interface ChatState {
  open: boolean;
  screen: ChatScreen;
  chat: {
    bot?: string;
    channel?: string;
    thread?: string;
    settings: boolean;
    newBot: boolean;
  };
  settings: { section: SettingsSection; plugin?: string; sessionType?: string };
  windows: ChatWindow[];
}

export const OPEN_CHAT_WINDOWS = 3;

const ChatShown = uiEvent("stelis.ChatShown", ChatView);
const ChatClosed = uiEvent("stelis.ChatClosed", z.object({}));
const ChatWindowOpened = uiEvent(
  "stelis.ChatWindowOpened",
  z.object({
    channel: z.string().min(1),
    thread: z.string().min(1).optional(),
    minimized: z.boolean().optional(),
  }),
);
const ChatWindowMinimized = uiEvent("stelis.ChatWindowMinimized", ChatPlace);
const ChatWindowClosed = uiEvent("stelis.ChatWindowClosed", ChatPlace);
const ChatEvent = eventUnion(
  ChatShown,
  ChatClosed,
  ChatWindowOpened,
  ChatWindowMinimized,
  ChatWindowClosed,
);

const initial: ChatState = {
  open: false,
  screen: "chat",
  chat: { settings: false, newBot: false },
  settings: { section: "plugins" },
  windows: [],
};

export const samePlace = (one: ChatPlace, other: ChatPlace) =>
  one.channel === other.channel && one.thread === other.thread;

const placeOf = ({ channel, thread }: ChatPlace): ChatPlace =>
  thread === undefined ? { channel } : { channel, thread };

function opened(
  windows: readonly ChatWindow[],
  place: ChatPlace,
  minimized: boolean,
): ChatWindow[] {
  const shown = placeOf(place);
  const present = windows.find((window) => samePlace(window, shown));
  if (minimized) {
    return present === undefined
      ? [...windows, { ...shown, minimized }]
      : [...windows];
  }
  const others = windows.filter((window) => !samePlace(window, shown));
  let over =
    others.filter((window) => !window.minimized).length -
    (OPEN_CHAT_WINDOWS - 1);
  return [
    ...others.map((window) => {
      if (over > 0 && !window.minimized) {
        over--;
        return { ...window, minimized: true };
      }
      return window;
    }),
    { ...shown, minimized: false },
  ];
}

function reduce(state: ChatState, event: z.infer<typeof ChatEvent>): ChatState {
  switch (event.type) {
    case "stelis.ChatClosed":
      return { ...initial, windows: state.windows };
    case "stelis.ChatWindowOpened":
      return {
        ...state,
        windows: opened(
          state.windows,
          event.payload,
          event.payload.minimized === true,
        ),
      };
    case "stelis.ChatWindowMinimized":
      return {
        ...state,
        windows: state.windows.map((window) =>
          samePlace(window, placeOf(event.payload))
            ? { ...window, minimized: true }
            : window,
        ),
      };
    case "stelis.ChatWindowClosed":
      return {
        ...state,
        windows: state.windows.filter(
          (window) => !samePlace(window, placeOf(event.payload)),
        ),
      };
    case "stelis.ChatShown":
      return shown(state, event.payload);
  }
}

function shown(state: ChatState, view: ChatView): ChatState {
  const open = { ...state, open: true, screen: view.screen };
  if (view.screen === "chat") {
    const newBot = view.newBot === true;
    const bot = newBot ? undefined : view.bot;
    const channel = newBot ? undefined : view.channel;
    const thread = channel === undefined ? undefined : view.thread;
    return {
      ...open,
      chat: {
        bot,
        channel,
        ...(thread === undefined ? {} : { thread }),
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
      ...open,
      settings:
        section === "sessionTypes"
          ? { section, sessionType: view.sessionType }
          : { section: "plugins", plugin: view.plugin },
    };
  }
  return open;
}

const commands = {
  ShowChat,
  CloseChat,
  OpenChatWindow,
  MinimizeChatWindow,
  CloseChatWindow,
};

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
    defineUiHandler({
      trigger: OpenChatWindow,
      handler: async ({ payload }, { emit }) =>
        emit(ChatWindowOpened.create(payload)),
    }),
    defineUiHandler({
      trigger: MinimizeChatWindow,
      handler: async ({ payload }, { emit }) =>
        emit(ChatWindowMinimized.create(payload)),
    }),
    defineUiHandler({
      trigger: CloseChatWindow,
      handler: async ({ payload }, { emit }) =>
        emit(ChatWindowClosed.create(payload)),
    }),
  ],
  events: ChatEvent,
  initial,
  reduce,
};
