import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type ChatEntry,
  type Envelope,
} from "stelisjs/react";
import { DiffLoaded, DiffLoadFailed } from "../../../events/events.ts";
import {
  initial as initialReviews,
  reviews,
  type State as Reviews,
} from "../../../events/projection.ts";
import type { Category, Range } from "../../../events/schema.ts";
import type { PatchFile } from "../shared/patch-model.ts";
import type { ThemePreference } from "../shared/theme.ts";
import { isEvent, type Action } from "./actions.ts";
import type { TreeFile } from "./chunks.ts";

export type Tab = Exclude<Category, "done">;
export type DiffStyle = "split" | "unified";
export type Unmodified = "show" | "hide";

export interface Prefs {
  diffStyle: DiffStyle;
  unmodified: Unmodified;
  theme: ThemePreference;
}
export interface Load {
  loading: boolean;
  failure?: string;
}
export interface Patches {
  snapshotId?: string;
  status: "reading" | "read" | "failed";
  files: PatchFile[];
  error?: string;
}
export interface Chats {
  entries: Record<string, ChatEntry[]>;
  latest: Record<string, string>;
  running: Record<string, string>;
}

export interface State {
  reviews: Reviews;
  chats: Chats;
  patches: Patches;
  app: { reviewId?: string; notice?: string };
  topbar: { loads: Record<string, Load>; prefs: Prefs };
  sidebar: { tab: Tab; selected?: TreeFile; inDone: boolean };
  main: { openChunkId?: string; basket: { snapshotId?: string; ranges: Range[] } };
}

export const initialPrefs: Prefs = { diffStyle: "split", unmodified: "show", theme: "system" };

export const initialState: State = {
  reviews: initialReviews,
  chats: { entries: {}, latest: {}, running: {} },
  patches: { status: "reading", files: [] },
  app: {},
  topbar: { loads: {}, prefs: initialPrefs },
  sidebar: { tab: "review", inDone: false },
  main: { basket: { ranges: [] } },
};

export function reviewer(state: State, action: Action): State {
  if (isEvent(action))
    return {
      ...state,
      reviews: reviews(state.reviews, action),
      chats: chats(state.chats, action),
      topbar: { ...state.topbar, loads: loadEnded(state.topbar.loads, action) },
    };
  switch (action.type) {
    case "reviewSelected":
      if (action.reviewId === state.app.reviewId) return state;
      return {
        ...state,
        app: { ...state.app, reviewId: action.reviewId },
        sidebar: { ...state.sidebar, selected: undefined, inDone: false },
        main: { ...state.main, openChunkId: undefined },
      };
    case "noticeShown":
      return { ...state, app: { ...state.app, notice: action.text } };
    case "noticeDismissed":
      return { ...state, app: { ...state.app, notice: undefined } };

    case "prefsChanged":
      return {
        ...state,
        topbar: { ...state.topbar, prefs: { ...state.topbar.prefs, ...action.prefs } },
      };
    case "loadRequested":
      return {
        ...state,
        topbar: {
          ...state.topbar,
          loads: { ...state.topbar.loads, [action.reviewId]: { loading: true } },
        },
      };
    case "loadRejected":
      return {
        ...state,
        topbar: {
          ...state.topbar,
          loads: {
            ...state.topbar.loads,
            [action.reviewId]: { loading: false, failure: action.reason },
          },
        },
      };

    case "tabChosen":
      return {
        ...state,
        sidebar: { tab: action.tab, selected: undefined, inDone: false },
        main: { ...state.main, openChunkId: undefined },
      };
    case "fileSelected":
      return {
        ...state,
        sidebar: { ...state.sidebar, selected: action.file, inDone: action.inDone },
        main: { ...state.main, openChunkId: undefined },
      };

    case "chunkOpened":
      return { ...state, main: { ...state.main, openChunkId: action.chunkId } };
    case "chunkClosed":
      return { ...state, main: { ...state.main, openChunkId: undefined } };
    case "rangesAdded": {
      const { snapshotId, ranges } = action;
      const { basket } = state.main;
      const kept = basket.snapshotId === snapshotId ? basket.ranges : [];
      return {
        ...state,
        main: { ...state.main, basket: { snapshotId, ranges: [...kept, ...ranges] } },
      };
    }
    case "basketCleared":
      return { ...state, main: { ...state.main, basket: { ranges: [] } } };

    case "patchesRequested":
      return { ...state, patches: { snapshotId: action.snapshotId, status: "reading", files: [] } };
    case "patchesRead":
      if (action.snapshotId !== state.patches.snapshotId) return state;
      return { ...state, patches: { ...state.patches, status: "read", files: action.files } };
    case "patchesFailed":
      if (action.snapshotId !== state.patches.snapshotId) return state;
      return { ...state, patches: { ...state.patches, status: "failed", error: action.reason } };
  }
}

function loadEnded(loads: Record<string, Load>, event: Envelope): Record<string, Load> {
  if (!DiffLoaded.is(event) && !DiffLoadFailed.is(event)) return loads;
  const { reviewId } = event.payload;
  return loads[reviewId]?.loading ? { ...loads, [reviewId]: { loading: false } } : loads;
}

function append(state: Chats, chatId: string, entry: ChatEntry): Chats {
  const entries = state.entries[chatId];
  if (!entries) return state;
  return { ...state, entries: { ...state.entries, [chatId]: [...entries, entry] } };
}

function chats(state: Chats, event: Envelope): Chats {
  if (ChatOpened.is(event)) {
    const { chatId, bot } = event.payload;
    return {
      ...state,
      entries: { ...state.entries, [chatId]: state.entries[chatId] ?? [] },
      latest: { ...state.latest, [bot]: chatId },
    };
  }
  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, content, attachments } = event.payload;
    return append(state, chatId, { id: messageId, from: "user", text: content, attachments });
  }
  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, content, notice } = event.payload;
    return append(state, chatId, {
      id: messageId,
      from: "bot",
      text: content,
      notice,
      runId: event.runId,
    });
  }
  if (RunStarted.is(event) && event.payload.runType === BOT_SESSION_RUN_TYPE)
    return {
      ...state,
      running: { ...state.running, [event.payload.runId]: String(event.payload.input["chatId"]) },
    };
  if (RunSucceeded.is(event) || RunFailed.is(event)) {
    const { [event.payload.runId]: chatId, ...running } = state.running;
    if (chatId === undefined) return state;
    const ended = { ...state, running };
    return RunFailed.is(event)
      ? append(ended, chatId, { id: event.id, from: "system", text: "", status: "failed" })
      : ended;
  }
  return state;
}
