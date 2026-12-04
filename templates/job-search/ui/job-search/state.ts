import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import { ChannelMessageSent } from "stelisjs/events";
import {
  ChatClosed,
  ChatMinimized,
  ChatOpened,
  ColumnVisibilityChanged,
  CommandFailed,
  FileTreeResized,
  JobAdsRead,
  JobAdsViewChanged,
  JobFileOpened,
  JobFileRead,
  JobFilesRead,
  JobRead,
  NoticeDismissed,
  PageOpened,
  ScenarioToggled,
  ScenariosRead,
  SessionClosed,
  SessionWatched,
} from "../../events/events.ts";
import {
  TREE_WIDTH,
  type Chat,
  type JobAd,
  type JobAdsPage,
  type JobAdsView,
  type JobFile,
  type JobFileContent,
  type ScenarioInfo,
} from "../../events/schema.ts";
import {
  initialJobSearch,
  jobOfThread,
  JobSearchEvent,
  reduceJobSearch,
  type JobSearchState,
} from "../../projections/jobSearch.ts";
import type { Route } from "./route.ts";

export const StoreEvent = eventUnion(
  JobSearchEvent,
  PageOpened,
  JobAdsViewChanged,
  JobAdsRead,
  ColumnVisibilityChanged,
  JobRead,
  ScenariosRead,
  CommandFailed,
  NoticeDismissed,
  JobFilesRead,
  JobFileRead,
  JobFileOpened,
  ScenarioToggled,
  FileTreeResized,
  SessionWatched,
  SessionClosed,
  ChatOpened,
  ChatMinimized,
  ChatClosed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface Notice {
  id: string;
  message: string;
}

export interface ChatWindow {
  chat: Chat;
  minimized: boolean;
}

export const MAX_OPEN_CHATS = 3;

export interface State extends JobSearchState, Route {
  view: JobAdsView;
  listed: JobAdsPage;
  hiddenColumns: string[];
  ads: Record<number, JobAd>;
  scenarios: ScenarioInfo[];
  searchScenarios: ScenarioInfo[];
  notices: Notice[];
  files: Record<number, JobFile[]>;
  contents: Record<number, Record<string, JobFileContent>>;
  opened: Record<number, Record<string, string>>;
  skipped: Record<number, string[]>;
  treeWidth: number;
  botMessages: Record<number, number>;
  watching?: string;
  chats: ChatWindow[];
}

export const initialView: JobAdsView = {
  duplicates: false,
  sort: { column: "foundAt", desc: true },
  page: 0,
  pageSize: 20,
};

export const initial: State = {
  ...initialJobSearch(),
  page: "jobs",
  view: initialView,
  listed: {
    rows: [],
    total: 0,
    facets: {
      status: {},
      remote: {},
      country: {},
      seniority: {},
      experience: {},
      source: {},
    },
  },
  hiddenColumns: ["employment", "applyBy", "source", "searchNum"],
  ads: {},
  scenarios: [],
  searchScenarios: [],
  notices: [],
  files: {},
  contents: {},
  opened: {},
  skipped: {},
  treeWidth: TREE_WIDTH.initial,
  botMessages: {},
  chats: [],
};

export const initialAt = (route: Route): State => ({
  ...initial,
  ...route,
  chats: route.page === "jobs" ? [{ chat: "searches", minimized: true }] : [],
});

const PROJECTED = new Set(JobSearchEvent.events.map((def) => def.name));

const sameView = (one: JobAdsView, other: JobAdsView) =>
  JSON.stringify(one) === JSON.stringify(other);

export function reduce(
  state: State,
  event: StoreEvent,
  envelope?: Envelope,
): State {
  if (PROJECTED.has(event.type)) {
    return envelope === undefined
      ? state
      : heard(
          {
            ...state,
            ...reduceJobSearch(state, event as JobSearchEvent, envelope),
          },
          event,
        );
  }
  switch (event.type) {
    case "PageOpened": {
      const { page, jobNum, searchNum, tab, file, runId } = event.payload;
      return { ...state, page, jobNum, searchNum, tab, file, runId };
    }
    case "JobFilesRead": {
      const { jobNum, files } = event.payload;
      return { ...state, files: { ...state.files, [jobNum]: files } };
    }
    case "JobFileRead": {
      const { jobNum, ...file } = event.payload;
      return {
        ...state,
        contents: {
          ...state.contents,
          [jobNum]: { ...state.contents[jobNum], [file.path]: file },
        },
      };
    }
    case "JobFileOpened": {
      const { jobNum, path, modifiedAt } = event.payload;
      return {
        ...state,
        opened: {
          ...state.opened,
          [jobNum]: { ...state.opened[jobNum], [path]: modifiedAt },
        },
      };
    }
    case "ScenarioToggled": {
      const { jobNum, scenario } = event.payload;
      const skipped = state.skipped[jobNum] ?? [];
      return {
        ...state,
        skipped: {
          ...state.skipped,
          [jobNum]: skipped.includes(scenario)
            ? skipped.filter((each) => each !== scenario)
            : [...skipped, scenario],
        },
      };
    }
    case "FileTreeResized":
      return { ...state, treeWidth: event.payload.width };
    case "JobAdsViewChanged":
      return { ...state, view: event.payload };
    case "JobAdsRead": {
      const { view, ...listed } = event.payload;
      return sameView(view, state.view) ? { ...state, listed } : state;
    }
    case "ColumnVisibilityChanged":
      return { ...state, hiddenColumns: event.payload.hidden };
    case "JobRead": {
      const { job } = event.payload;
      return { ...state, ads: { ...state.ads, [job.jobNum]: job } };
    }
    case "ScenariosRead":
      return { ...state, ...event.payload };
    case "CommandFailed": {
      const { id, reason } = event.payload;
      const message = reason.trim().split("\n")[0] ?? "";
      return { ...state, notices: [...state.notices, { id, message }] };
    }
    case "SessionWatched":
      return { ...state, watching: event.payload.runId };
    case "SessionClosed": {
      const { watching: _, ...closed } = state;
      return closed;
    }
    case "ChatOpened":
      return { ...state, chats: opened(state.chats, event.payload.chat) };
    case "ChatMinimized": {
      const { chat } = event.payload;
      return {
        ...state,
        chats: state.chats.map((each) =>
          each.chat === chat ? { chat, minimized: true } : each,
        ),
      };
    }
    case "ChatClosed": {
      const { chat } = event.payload;
      return {
        ...state,
        chats: state.chats.filter((each) => each.chat !== chat),
      };
    }
    case "NoticeDismissed":
      return {
        ...state,
        notices: state.notices.filter(({ id }) => id !== event.payload.id),
      };
    default:
      return state;
  }
}

function opened(chats: ChatWindow[], chat: Chat): ChatWindow[] {
  const others = chats.filter((each) => each.chat !== chat);
  const open = others.filter(({ minimized }) => !minimized);
  const crowded = new Set(
    open
      .slice(0, Math.max(0, open.length - MAX_OPEN_CHATS + 1))
      .map((each) => each.chat),
  );
  return [
    ...others.map((each) =>
      crowded.has(each.chat) ? { ...each, minimized: true } : each,
    ),
    { chat, minimized: false },
  ];
}

function heard(state: State, event: StoreEvent): State {
  if (event.type !== ChannelMessageSent.name) {
    return state;
  }
  const { threadId, authorId } = event.payload;
  const job = jobOfThread(state, threadId);
  return job === undefined || authorId === "user"
    ? state
    : {
        ...state,
        botMessages: {
          ...state.botMessages,
          [job.jobNum]: (state.botMessages[job.jobNum] ?? 0) + 1,
        },
      };
}
