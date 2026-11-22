import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
  NoticeDismissed,
  RepositoryRead,
  IssueLoaded,
  IssueLoading,
  IssueSelected,
  IssueViewClosed,
  ScreenshotRead,
  ScreenshotsRead,
} from "../../events/events.ts";
import type {
  DiffStat,
  Page,
  Repository,
  ScenarioScreenshots,
} from "../../events/schema.ts";
import {
  DONE,
  IssueEvent,
  MERGED,
  reduceIssue,
  type IssueState,
} from "../../projections/issueProjection.ts";
import {
  initialPage,
  PageEvent,
  reducePage,
  type PageState,
} from "../../projections/pageProjection.ts";

export const StoreEvent = eventUnion(
  PageEvent,
  RepositoryRead,
  DiffRead,
  ScreenshotsRead,
  ScreenshotRead,
  IssueSelected,
  IssueViewClosed,
  IssueLoading,
  IssueLoaded,
  CommandFailed,
  NoticeDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface Notice {
  id: string;
  type: "error" | "info";
  message: string;
}

export interface IssueScreenshots {
  scenarios: ScenarioScreenshots[];
  images: Record<string, string>;
}

export interface LoadedIssue {
  state?: IssueState;
  pending: { event: IssueEvent; envelope: Envelope }[];
}

export interface State extends PageState {
  repository?: Repository;
  diffs: Record<number, DiffStat>;
  screenshots: Record<number, IssueScreenshots>;
  selected?: number;
  page?: Page;
  stage?: string;
  stepId?: string;
  loaded: Record<number, LoadedIssue>;
  notices: Notice[];
  noticed: number;
}

export const initial: State = {
  ...initialPage(),
  diffs: {},
  screenshots: {},
  loaded: {},
  notices: [],
  noticed: 0,
};

const CLOSED = {
  selected: undefined,
  page: undefined,
  stage: undefined,
  stepId: undefined,
};

function notify(state: State, type: Notice["type"], message: string): State {
  const noticed = state.noticed + 1;
  return {
    ...state,
    noticed,
    notices: [...state.notices, { id: `${noticed}`, type, message }],
  };
}

const PAGE_TYPES = new Set(PageEvent.events.map((def) => def.name));

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

function follow(state: State, event: IssueEvent, envelope: Envelope): State {
  const issues = Object.entries(state.loaded);
  if (issues.length === 0) {
    return state;
  }
  const loaded = issues.map(([issueNum, issue]): [string, LoadedIssue] => [
    issueNum,
    issue.state === undefined
      ? { pending: [...issue.pending, { event, envelope }] }
      : {
          state: reduceIssue(Number(issueNum), issue.state, event, envelope),
          pending: [],
        },
  ]);
  return { ...state, loaded: Object.fromEntries(loaded) };
}

function caughtUp(
  issueNum: number,
  loading: LoadedIssue,
  state: IssueState,
): LoadedIssue {
  const caught = loading.pending
    .filter(({ envelope }) => envelope.position > state.position)
    .reduce(
      (folded, { event, envelope }) =>
        reduceIssue(issueNum, folded, event, envelope),
      state,
    );
  return { state: caught, pending: [] };
}

export function reduce(
  state: State,
  event: StoreEvent,
  envelope?: Envelope,
): State {
  const paged =
    envelope && PAGE_TYPES.has(event.type)
      ? reducePage(state, event as PageEvent, envelope)
      : state;
  const next =
    envelope && ISSUE_TYPES.has(event.type)
      ? follow(paged, event as IssueEvent, envelope)
      : paged;
  switch (event.type) {
    case "IssueDeleted": {
      const { issueNum } = event.payload;
      const { [issueNum]: _, ...loaded } = next.loaded;
      const kept = { ...next, loaded };
      return issueNum === state.selected
        ? notify(
            { ...kept, ...CLOSED },
            "info",
            `Issue #${issueNum} was deleted.`,
          )
        : kept;
    }
    case "RepositoryRead":
      return { ...state, repository: event.payload };
    case "DiffRead": {
      const { issueNum, ...diff } = event.payload;
      return { ...state, diffs: { ...state.diffs, [issueNum]: diff } };
    }
    case "ScreenshotsRead": {
      const { issueNum, scenarios } = event.payload;
      const screenshots = {
        ...state.screenshots,
        [issueNum]: { scenarios, images: {} },
      };
      return { ...state, screenshots };
    }
    case "ScreenshotRead": {
      const { issueNum, file, url } = event.payload;
      const read = state.screenshots[issueNum];
      if (!read) {
        return state;
      }
      const images = { ...read.images, [file]: url };
      return {
        ...state,
        screenshots: { ...state.screenshots, [issueNum]: { ...read, images } },
      };
    }
    case "IssueSelected": {
      const { issueNum, page, stage, stepId } = event.payload;
      return { ...state, selected: issueNum, page, stage, stepId };
    }
    case "IssueViewClosed":
      return { ...state, ...CLOSED };
    case "IssueLoading": {
      const { issueNum } = event.payload;
      return state.loaded[issueNum]
        ? state
        : {
            ...state,
            loaded: { ...state.loaded, [issueNum]: { pending: [] } },
          };
    }
    case "IssueLoaded": {
      const { issueNum } = event.payload;
      const loading = state.loaded[issueNum];
      if (!loading || loading.state !== undefined) {
        return state;
      }
      const issue = caughtUp(issueNum, loading, event.payload.state);
      return { ...state, loaded: { ...state.loaded, [issueNum]: issue } };
    }
    case "CommandFailed": {
      const { reason } = event.payload;
      return notify(
        state,
        reason === MERGED || reason === DONE ? "info" : "error",
        reason,
      );
    }
    case "NoticeDismissed":
      return {
        ...state,
        notices: state.notices.filter(({ id }) => id !== event.payload.id),
      };
    default:
      return next;
  }
}
