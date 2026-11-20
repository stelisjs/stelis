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
import type { DiffStat, Page, Repository, ScenarioScreenshots } from "../../events/schema.ts";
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

export interface OpenedIssue {
  issueNum: number;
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
  opened?: OpenedIssue;
  notices: Notice[];
  noticed: number;
}

export const initial: State = {
  ...initialPage(),
  diffs: {},
  screenshots: {},
  notices: [],
  noticed: 0,
};

const CLOSED = {
  selected: undefined,
  page: undefined,
  stage: undefined,
  stepId: undefined,
  opened: undefined,
};

function notify(state: State, type: Notice["type"], message: string): State {
  const noticed = state.noticed + 1;
  return { ...state, noticed, notices: [...state.notices, { id: `${noticed}`, type, message }] };
}

const PAGE_TYPES = new Set(PageEvent.events.map((def) => def.name));

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

function follow(state: State, event: IssueEvent, envelope: Envelope): State {
  const { opened } = state;
  if (opened === undefined) {
    return state;
  }
  if (opened.state === undefined) {
    return { ...state, opened: { ...opened, pending: [...opened.pending, { event, envelope }] } };
  }
  const followed = reduceIssue(opened.issueNum, opened.state, event, envelope);
  return { ...state, opened: { ...opened, state: followed } };
}

function loaded(opened: OpenedIssue, state: IssueState): OpenedIssue {
  const caught = opened.pending
    .filter(({ envelope }) => envelope.position > state.position)
    .reduce(
      (folded, { event, envelope }) => reduceIssue(opened.issueNum, folded, event, envelope),
      state,
    );
  return { issueNum: opened.issueNum, state: caught, pending: [] };
}

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  const paged =
    envelope && PAGE_TYPES.has(event.type)
      ? reducePage(state, event as PageEvent, envelope)
      : state;
  const next =
    envelope && ISSUE_TYPES.has(event.type) ? follow(paged, event as IssueEvent, envelope) : paged;
  switch (event.type) {
    case "IssueDeleted":
      return event.payload.issueNum === state.selected
        ? notify({ ...next, ...CLOSED }, "info", `Issue #${event.payload.issueNum} was deleted.`)
        : next;
    case "RepositoryRead":
      return { ...state, repository: event.payload };
    case "DiffRead": {
      const { issueNum, ...diff } = event.payload;
      return { ...state, diffs: { ...state.diffs, [issueNum]: diff } };
    }
    case "ScreenshotsRead": {
      const { issueNum, scenarios } = event.payload;
      const screenshots = { ...state.screenshots, [issueNum]: { scenarios, images: {} } };
      return { ...state, screenshots };
    }
    case "ScreenshotRead": {
      const { issueNum, file, url } = event.payload;
      const read = state.screenshots[issueNum];
      if (!read) {
        return state;
      }
      const images = { ...read.images, [file]: url };
      return { ...state, screenshots: { ...state.screenshots, [issueNum]: { ...read, images } } };
    }
    case "IssueSelected": {
      const { issueNum, page, stage, stepId } = event.payload;
      return { ...state, selected: issueNum, page, stage, stepId };
    }
    case "IssueViewClosed":
      return { ...state, ...CLOSED };
    case "IssueLoading": {
      const { issueNum } = event.payload;
      return state.opened?.issueNum === issueNum
        ? state
        : { ...state, opened: { issueNum, pending: [] } };
    }
    case "IssueLoaded": {
      const { opened } = state;
      if (opened?.issueNum !== event.payload.issueNum || opened.state !== undefined) {
        return state;
      }
      return { ...state, opened: loaded(opened, event.payload.state) };
    }
    case "CommandFailed": {
      const { reason } = event.payload;
      return notify(state, reason === MERGED || reason === DONE ? "info" : "error", reason);
    }
    case "NoticeDismissed":
      return { ...state, notices: state.notices.filter(({ id }) => id !== event.payload.id) };
    default:
      return next;
  }
}
