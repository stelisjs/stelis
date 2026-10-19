import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageSent,
  ChatOpened,
  eventUnion,
  type Envelope,
} from "stelisjs/events";
import type { ChatEntry } from "stelisjs/react";
import type { z } from "zod";
import {
  SelectionCleared,
  ChunkClosed,
  ChunkOpened,
  CommandFailed,
  FileSelected,
  LinesSorted,
  LoadRejected,
  LoadRequested,
  ModeChosen,
  NewReviewClosed,
  NewReviewFailed,
  NewReviewOpened,
  NoticeDismissed,
  PatchesFailed,
  PatchesRead,
  PatchesRequested,
  PrefsChanged,
  PullRequestOpened,
  QuestionClosed,
  QuestionOpened,
  RangesAdded,
  RefsListed,
  ReviewRequested,
  ReviewSelected,
  SidebarResized,
  DoneResized,
  SortFailed,
  SortRequested,
  TabChosen,
  ViewRestored,
} from "../../../events/events.ts";
import {
  initial as initialReviews,
  ReviewEvent,
  reviews,
  type State as Reviews,
} from "../../../events/projection.ts";
import type { Mode, Prefs, Range, RepoRefs, Tab, TreeFile } from "../../../events/schema.ts";
import { parsePatch, type PatchFile } from "../shared/patch-model.ts";

export const StoreEvent = eventUnion(
  ReviewEvent,
  ChatOpened,
  ChatMessageSent,
  ViewRestored,
  ReviewSelected,
  CommandFailed,
  NoticeDismissed,
  PrefsChanged,
  LoadRequested,
  LoadRejected,
  NewReviewOpened,
  NewReviewClosed,
  ModeChosen,
  RefsListed,
  ReviewRequested,
  NewReviewFailed,
  TabChosen,
  FileSelected,
  SidebarResized,
  DoneResized,
  PullRequestOpened,
  ChunkOpened,
  ChunkClosed,
  QuestionOpened,
  QuestionClosed,
  RangesAdded,
  SelectionCleared,
  SortRequested,
  LinesSorted,
  SortFailed,
  PatchesRequested,
  PatchesRead,
  PatchesFailed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export const SIDEBAR_WIDTH = { min: 224, max: 640, initial: 288 };
export const DONE_HEIGHT = { min: 72, max: 1200, initial: 240 };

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
export interface Question {
  snapshotId: string;
  ranges: Range[];
}
export interface NewReview {
  open?: boolean;
  repo: string;
  mode: Mode;
  refs: RepoRefs;
  busy: boolean;
  error?: string;
}

export interface State {
  reviews: Reviews;
  chats: Chats;
  patches: Patches;
  app: { reviewId?: string; notice?: string };
  topbar: { loads: Record<string, Load>; prefs: Prefs; newReview: NewReview };
  sidebar: {
    tab: Tab;
    selected?: TreeFile;
    inDone: boolean;
    pullRequest: boolean;
    width: number;
    doneHeight: number;
  };
  main: {
    openChunkId?: string;
    selection: { snapshotId?: string; ranges: Range[] };
    question?: Question;
    sorting: boolean;
    sortError?: string;
  };
}

export const initial: State = {
  reviews: initialReviews,
  chats: { entries: {}, latest: {}, running: {} },
  patches: { status: "reading", files: [] },
  app: {},
  topbar: {
    loads: {},
    prefs: { diffStyle: "split", unmodified: "show", theme: "system" },
    newReview: {
      repo: "",
      mode: "working",
      refs: { branches: [], commits: [], pulls: [] },
      busy: false,
    },
  },
  sidebar: {
    tab: "review",
    inDone: false,
    pullRequest: false,
    width: SIDEBAR_WIDTH.initial,
    doneHeight: DONE_HEIGHT.initial,
  },
  main: { selection: { ranges: [] }, sorting: false },
};

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  switch (event.type) {
    case "ViewRestored": {
      const { reviewId, prefs, repo, sidebarWidth, doneHeight } = event.payload;
      return {
        ...state,
        app: { ...state.app, reviewId },
        topbar: {
          ...state.topbar,
          prefs: { ...state.topbar.prefs, ...prefs },
          newReview: { ...state.topbar.newReview, repo },
        },
        sidebar: {
          ...state.sidebar,
          width: sidebarWidth ?? state.sidebar.width,
          doneHeight: doneHeight ?? state.sidebar.doneHeight,
        },
      };
    }
    case "ReviewSelected":
      if (event.payload.reviewId === state.app.reviewId) return state;
      return {
        ...state,
        app: { ...state.app, reviewId: event.payload.reviewId },
        sidebar: { ...state.sidebar, selected: undefined, inDone: false, pullRequest: false },
        main: { ...closed(state.main), openChunkId: undefined },
      };
    case "CommandFailed":
      return { ...state, app: { ...state.app, notice: event.payload.reason } };
    case "NoticeDismissed":
      return { ...state, app: { ...state.app, notice: undefined } };

    case "PrefsChanged":
      return withTopbar(state, { prefs: { ...state.topbar.prefs, ...event.payload.prefs } });
    case "LoadRequested":
      return withLoad(state, event.payload.reviewId, { loading: true });
    case "LoadRejected":
      return withLoad(state, event.payload.reviewId, {
        loading: false,
        failure: event.payload.reason,
      });

    case "NewReviewOpened":
      return withNewReview(state, { open: true, error: undefined });
    case "NewReviewClosed":
      return withNewReview(state, { open: false, busy: false, error: undefined });
    case "ModeChosen":
      return withNewReview(state, { mode: event.payload.mode });
    case "RefsListed":
      return withNewReview(state, { refs: event.payload.refs, error: undefined });
    case "ReviewRequested":
      return withNewReview(state, { repo: event.payload.repo, busy: true, error: undefined });
    case "NewReviewFailed":
      return withNewReview(state, { busy: false, error: event.payload.reason });

    case "TabChosen":
      return {
        ...state,
        sidebar: {
          ...state.sidebar,
          tab: event.payload.tab,
          selected: undefined,
          inDone: false,
          pullRequest: false,
        },
        main: { ...closed(state.main), openChunkId: undefined },
      };
    case "FileSelected": {
      const { file, inDone } = event.payload;
      return {
        ...state,
        sidebar: { ...state.sidebar, selected: file, inDone, pullRequest: false },
        main: { ...closed(state.main), openChunkId: undefined },
      };
    }
    case "PullRequestOpened":
      return {
        ...state,
        sidebar: { ...state.sidebar, selected: undefined, inDone: false, pullRequest: true },
        main: { ...closed(state.main), openChunkId: undefined },
      };
    case "SidebarResized":
      return { ...state, sidebar: { ...state.sidebar, width: event.payload.width } };
    case "DoneResized":
      return { ...state, sidebar: { ...state.sidebar, doneHeight: event.payload.height } };

    case "ChunkOpened":
      return { ...state, main: { ...closed(state.main), openChunkId: event.payload.chunkId } };
    case "ChunkClosed":
      return { ...state, main: { ...state.main, openChunkId: undefined } };
    case "QuestionOpened":
      return {
        ...state,
        main: { ...state.main, question: event.payload, sortError: undefined },
      };
    case "QuestionClosed":
      return { ...state, main: closed(state.main) };
    case "RangesAdded": {
      const { snapshotId, ranges } = event.payload;
      const { selection } = state.main;
      const kept = selection.snapshotId === snapshotId ? selection.ranges : [];
      return {
        ...state,
        main: { ...state.main, selection: { snapshotId, ranges: [...kept, ...ranges] } },
      };
    }
    case "SelectionCleared":
      return { ...state, main: { ...state.main, selection: { ranges: [] } } };
    case "SortRequested":
      return { ...state, main: { ...state.main, sorting: true, sortError: undefined } };
    case "LinesSorted":
      return {
        ...state,
        main: { ...closed(state.main), selection: { ranges: [] }, sorting: false },
      };
    case "SortFailed":
      return {
        ...state,
        main: { ...state.main, sorting: false, sortError: event.payload.reason },
      };

    case "PatchesRequested":
      return {
        ...state,
        patches: { snapshotId: event.payload.snapshotId, status: "reading", files: [] },
      };
    case "PatchesRead": {
      const { snapshotId, patches } = event.payload;
      if (snapshotId !== state.patches.snapshotId) return state;
      const files = patches.flatMap(({ part, patch }) => parsePatch(part, patch));
      return { ...state, patches: { ...state.patches, status: "read", files } };
    }
    case "PatchesFailed": {
      const { snapshotId, reason } = event.payload;
      if (snapshotId !== state.patches.snapshotId) return state;
      return { ...state, patches: { ...state.patches, status: "failed", error: reason } };
    }

    case "stelis.ChatOpened":
    case "stelis.ChatMessageSent":
      return { ...state, chats: chats(state.chats, event, envelope) };
    default:
      return {
        ...state,
        reviews: reviews(state.reviews, event),
        chats: chats(state.chats, event, envelope),
        topbar: { ...state.topbar, loads: loadEnded(state.topbar.loads, event) },
      };
  }
}

function closed(main: State["main"]): State["main"] {
  return { ...main, question: undefined, sortError: undefined };
}

function withTopbar(state: State, topbar: Partial<State["topbar"]>): State {
  return { ...state, topbar: { ...state.topbar, ...topbar } };
}

function withNewReview(state: State, newReview: Partial<NewReview>): State {
  return withTopbar(state, { newReview: { ...state.topbar.newReview, ...newReview } });
}

function withLoad(state: State, reviewId: string, load: Load): State {
  return withTopbar(state, { loads: { ...state.topbar.loads, [reviewId]: load } });
}

function loadEnded(loads: Record<string, Load>, event: ReviewEvent): Record<string, Load> {
  if (event.type !== "DiffLoaded" && event.type !== "DiffLoadFailed") return loads;
  const { reviewId } = event.payload;
  return loads[reviewId]?.loading ? { ...loads, [reviewId]: { loading: false } } : loads;
}

function append(state: Chats, chatId: string, entry: ChatEntry): Chats {
  const entries = state.entries[chatId];
  if (!entries) return state;
  return { ...state, entries: { ...state.entries, [chatId]: [...entries, entry] } };
}

function chats(state: Chats, event: StoreEvent, envelope?: Envelope): Chats {
  switch (event.type) {
    case "stelis.ChatOpened": {
      const { chatId, bot } = event.payload;
      return {
        ...state,
        entries: { ...state.entries, [chatId]: state.entries[chatId] ?? [] },
        latest: { ...state.latest, [bot]: chatId },
      };
    }
    case "stelis.ChatMessageReceived": {
      const { chatId, messageId, content, attachments } = event.payload;
      return append(state, chatId, { id: messageId, from: "user", text: content, attachments });
    }
    case "stelis.ChatMessageSent": {
      const { chatId, messageId, content, notice } = event.payload;
      return append(state, chatId, {
        id: messageId,
        from: "bot",
        text: content,
        notice,
        runId: envelope?.runId,
      });
    }
    case "stelis.RunStarted": {
      const { runType, runId, input } = event.payload;
      if (runType !== BOT_SESSION_RUN_TYPE) return state;
      return { ...state, running: { ...state.running, [runId]: String(input["chatId"]) } };
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { [event.payload.runId]: chatId, ...running } = state.running;
      if (chatId === undefined) return state;
      const ended = { ...state, running };
      return event.type === "stelis.RunFailed"
        ? append(ended, chatId, {
            id: `${event.payload.runId}:failed`,
            from: "system",
            text: "",
            status: "failed",
          })
        : ended;
    }
    default:
      return state;
  }
}
