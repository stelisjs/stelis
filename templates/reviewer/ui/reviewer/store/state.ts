import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageSent,
  ChatOpened,
  ChatToolFinished,
  ChatToolStarted,
  eventUnion,
  type Envelope,
} from "stelisjs/events";
import type { ChatEntry, ChatToolCall } from "stelisjs/react";
import type { z } from "zod";
import {
  SelectionCleared,
  ChunkClosed,
  ChunkOpened,
  CommandFailed,
  DefinitionFailed,
  DefinitionRequested,
  DefinitionShown,
  DefinitionsClosed,
  DefinitionsFound,
  FileSelected,
  AskedForGuide,
  AskForGuideFailed,
  AskingForGuide,
  GuideChosen,
  GuideClosed,
  GuidesResized,
  GuideStepShown,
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
  PullRequestChecked,
  PullRequestOpened,
  QuestionClosed,
  QuestionOpened,
  RangesAdded,
  RefsListed,
  ReviewRequested,
  ReviewSelected,
  SidebarResized,
  SortFailed,
  SortRequested,
  SourceFailed,
  SourceRead,
  SourceRequested,
  TabChosen,
  ViewRestored,
  WentBack,
} from "../../../events/events.ts";
import {
  initial as initialReviews,
  ReviewEvent,
  reviews,
  type State as Reviews,
} from "../../../events/projection.ts";
import type {
  Mode,
  Prefs,
  Range,
  RepoRefs,
  DefinitionLookup,
  DefinitionTarget,
  Tab,
  TreeFile,
} from "../../../events/schema.ts";
import { parsePatch, type PatchFile } from "../shared/patch-model.ts";
import { treeFile } from "./chunks.ts";
import { currentReview } from "./selectors.ts";

export const StoreEvent = eventUnion(
  ReviewEvent,
  ChatOpened,
  ChatMessageSent,
  ChatToolStarted,
  ChatToolFinished,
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
  PullRequestOpened,
  PullRequestChecked,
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
  DefinitionRequested,
  DefinitionsFound,
  DefinitionShown,
  DefinitionFailed,
  WentBack,
  DefinitionsClosed,
  GuideChosen,
  GuideClosed,
  GuidesResized,
  GuideStepShown,
  AskingForGuide,
  AskedForGuide,
  AskForGuideFailed,
  SourceRequested,
  SourceRead,
  SourceFailed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export const SIDEBAR_WIDTH = { min: 224, max: 640, initial: 288 };
export const GUIDES_WIDTH = { min: 200, max: 640, initial: 240 };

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
export interface Source {
  status: "reading" | "read" | "failed";
  text?: string;
  error?: string;
}
export const sourceKey = (snapshotId: string, path: string) => `${snapshotId}:${path}`;
export interface Chats {
  entries: Record<string, ChatEntry[]>;
  latest: Record<string, string>;
  running: Record<string, string>;
}
export interface Question {
  snapshotId: string;
  ranges: Range[];
}
export interface Definition {
  id: string;
  lookup: DefinitionLookup & { word: string };
  targets: DefinitionTarget[];
  files: Record<string, string>;
  index: number;
  status: "finding" | "found" | "failed";
  error?: string;
}
export interface GuideState {
  activeId?: string;
  width: number;
  steps: Record<string, number>;
  shown: number;
  asking: boolean;
  askError?: string;
  asked: number;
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
  sources: Record<string, Source>;
  app: { reviewId?: string; notice?: string };
  topbar: {
    loads: Record<string, Load>;
    heads: Record<string, string>;
    prefs: Prefs;
    newReview: NewReview;
  };
  sidebar: {
    tab: Tab;
    selected?: TreeFile;
    pullRequest: boolean;
    width: number;
  };
  main: {
    openChunkId?: string;
    breakpoint?: { guideId: string; index: number };
    selection: { snapshotId?: string; ranges: Range[] };
    question?: Question;
    sorting: boolean;
    sortError?: string;
    definitions: Definition[];
  };
  guide: GuideState;
}

export const initial: State = {
  reviews: initialReviews,
  chats: { entries: {}, latest: {}, running: {} },
  patches: { status: "reading", files: [] },
  sources: {},
  app: {},
  topbar: {
    loads: {},
    heads: {},
    prefs: { diffStyle: "split", unmodified: "show", theme: "system", guides: "hide" },
    newReview: {
      repo: "",
      mode: "working",
      refs: { branches: [], commits: [], pulls: [] },
      busy: false,
    },
  },
  sidebar: {
    tab: "review",
    pullRequest: false,
    width: SIDEBAR_WIDTH.initial,
  },
  main: { selection: { ranges: [] }, sorting: false, definitions: [] },
  guide: { width: GUIDES_WIDTH.initial, steps: {}, shown: 0, asking: false, asked: 0 },
};

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  switch (event.type) {
    case "ViewRestored": {
      const { reviewId, prefs, repo, sidebarWidth, guidesWidth } = event.payload;
      return {
        ...state,
        app: { ...state.app, reviewId },
        topbar: {
          ...state.topbar,
          prefs: { ...state.topbar.prefs, ...prefs },
          newReview: { ...state.topbar.newReview, repo },
        },
        sidebar: { ...state.sidebar, width: sidebarWidth ?? state.sidebar.width },
        guide: { ...state.guide, width: guidesWidth ?? state.guide.width },
      };
    }
    case "ReviewSelected":
      if (event.payload.reviewId === state.app.reviewId) return state;
      return {
        ...state,
        app: { ...state.app, reviewId: event.payload.reviewId },
        sidebar: { ...state.sidebar, selected: undefined, pullRequest: false },
        main: away(state.main),
        guide: { ...state.guide, activeId: undefined, asking: false, askError: undefined },
      };
    case "CommandFailed":
      return { ...state, app: { ...state.app, notice: event.payload.reason } };
    case "NoticeDismissed":
      return { ...state, app: { ...state.app, notice: undefined } };

    case "PrefsChanged":
      return withTopbar(state, { prefs: { ...state.topbar.prefs, ...event.payload.prefs } });
    case "LoadRequested":
      return withLoad(state, event.payload.reviewId, { loading: true });
    case "PullRequestChecked": {
      const { reviewId, head } = event.payload;
      return withTopbar(state, { heads: { ...state.topbar.heads, [reviewId]: head } });
    }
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
          pullRequest: false,
        },
        main: away(state.main),
      };
    case "FileSelected":
      return {
        ...state,
        sidebar: { ...state.sidebar, selected: event.payload.file, pullRequest: false },
        main: away(state.main),
      };
    case "PullRequestOpened":
      return {
        ...state,
        sidebar: { ...state.sidebar, selected: undefined, pullRequest: true },
        main: away(state.main),
      };
    case "SidebarResized":
      return { ...state, sidebar: { ...state.sidebar, width: event.payload.width } };

    case "ChunkOpened":
      return { ...state, main: { ...away(state.main), openChunkId: event.payload.chunkId } };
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

    case "DefinitionRequested": {
      const { id, lookup } = event.payload;
      const opened: Definition = {
        id,
        lookup,
        targets: [],
        files: {},
        index: 0,
        status: "finding",
      };
      return withMain(state, { definitions: [...state.main.definitions, opened] });
    }
    case "DefinitionsFound": {
      const { id, targets, files } = event.payload;
      return withDefinition(state, id, () => ({ targets, files, status: "found" }));
    }
    case "DefinitionShown":
      return withDefinition(state, event.payload.id, () => ({ index: event.payload.index }));
    case "DefinitionFailed":
      return withDefinition(state, event.payload.id, () => ({
        status: "failed",
        error: event.payload.reason,
      }));
    case "WentBack":
      return withMain(state, { definitions: state.main.definitions.slice(0, -1) });
    case "DefinitionsClosed":
      return withMain(state, { definitions: [] });

    case "GuideChosen":
      return guideChosen(state, event.payload.guideId);
    case "GuideClosed":
      return withMain(withGuide(state, { activeId: undefined }), { breakpoint: undefined });
    case "GuidesResized":
      return withGuide(state, { width: event.payload.width });
    case "GuideStepShown":
      return guideStep(state, event.payload.index);
    case "AskingForGuide":
      return withGuide(state, { asking: true, askError: undefined });
    case "AskedForGuide":
      return withGuide(state, { asking: false, asked: state.guide.asked + 1 });
    case "AskForGuideFailed":
      return withGuide(state, { asking: false, askError: event.payload.reason });

    case "SourceRequested":
      return withSource(state, event.payload, { status: "reading" });
    case "SourceRead":
      return withSource(state, event.payload, { status: "read", text: event.payload.text });
    case "SourceFailed":
      return withSource(state, event.payload, { status: "failed", error: event.payload.reason });

    case "stelis.ChatOpened":
    case "stelis.ChatMessageSent":
    case "stelis.ChatToolStarted":
    case "stelis.ChatToolFinished":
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

function away(main: State["main"]): State["main"] {
  return { ...closed(main), openChunkId: undefined, breakpoint: undefined, definitions: [] };
}

function withSource(
  state: State,
  { snapshotId, path }: { snapshotId: string; path: string },
  source: Source,
): State {
  return { ...state, sources: { ...state.sources, [sourceKey(snapshotId, path)]: source } };
}

function withMain(state: State, main: Partial<State["main"]>): State {
  return { ...state, main: { ...state.main, ...main } };
}

function withDefinition(
  state: State,
  id: string,
  change: (definition: Definition) => Partial<Definition>,
): State {
  return withMain(state, {
    definitions: state.main.definitions.map((definition) =>
      definition.id === id ? { ...definition, ...change(definition) } : definition,
    ),
  });
}

function withGuide(state: State, guide: Partial<GuideState>): State {
  return { ...state, guide: { ...state.guide, ...guide } };
}

function guideChosen(state: State, guideId: string): State {
  const chosen = withGuide(state, { activeId: guideId });
  const guide = currentReview(state)?.guides[guideId];
  if (guide?.kind !== "debug") return chosen;
  const last = Math.max(0, guide.steps.length - 1);
  return atBreakpoint(chosen, guideId, Math.min(state.guide.steps[guideId] ?? 0, last));
}

function atBreakpoint(state: State, guideId: string, index: number): State {
  return {
    ...state,
    sidebar: { ...state.sidebar, selected: undefined, pullRequest: false },
    main: { ...away(state.main), breakpoint: { guideId, index } },
  };
}

function guideStep(state: State, index: number): State {
  const review = currentReview(state);
  const { activeId } = state.guide;
  const guide = activeId ? review?.guides[activeId] : undefined;
  if (!guide) return state;
  const shown = withGuide(state, {
    steps: { ...state.guide.steps, [guide.guideId]: index },
    shown: state.guide.shown + 1,
  });
  const step = guide.steps[index];
  if (step?.breakpoint) return atBreakpoint(shown, guide.guideId, index);
  if (!step?.location) return shown;
  const { part, file: path } = step.location;
  return {
    ...shown,
    sidebar: {
      ...state.sidebar,
      tab: "review",
      selected: treeFile(review, part, path),
      pullRequest: false,
    },
    main: away(state.main),
  };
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

function finishTools(
  state: Chats,
  chatId: string,
  callId: string | undefined,
  result: Partial<ChatToolCall>,
): Chats {
  const entries = state.entries[chatId];
  if (!entries) return state;
  const finished = entries.map((entry) =>
    entry.tool?.status === "running" && (callId === undefined || entry.id === callId)
      ? { ...entry, tool: { ...entry.tool, ...result } }
      : entry,
  );
  return { ...state, entries: { ...state.entries, [chatId]: finished } };
}

function toolResult(output: string | undefined, error: string | undefined): Partial<ChatToolCall> {
  if (error !== undefined) return { status: "failed", output: error };
  return output === undefined ? { status: "done" } : { status: "done", output };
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
    case "stelis.ChatToolStarted": {
      const { chatId, callId, tool, summary, input } = event.payload;
      return append(state, chatId, {
        id: callId,
        from: "tool",
        text: summary,
        tool: { name: tool, status: "running", ...(input ? { input } : {}) },
      });
    }
    case "stelis.ChatToolFinished": {
      const { chatId, callId, output, error } = event.payload;
      return finishTools(state, chatId, callId, toolResult(output, error));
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
      const ended = finishTools({ ...state, running }, chatId, undefined, { status: "done" });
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
