import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
  ScreenshotRead,
  ScreenshotsRead,
} from "../../events/events.ts";
import type { DiffStat, Page, Repository, ScenarioScreenshots } from "../../events/schema.ts";
import { DONE, MERGED } from "../../projections/issuesProjection.ts";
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

export interface State extends PageState {
  repository?: Repository;
  diffs: Record<number, DiffStat>;
  screenshots: Record<number, IssueScreenshots>;
  selected?: number;
  page?: Page;
  stage?: string;
  stepId?: string;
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

const CLOSED = { selected: undefined, page: undefined, stage: undefined, stepId: undefined };

function notify(state: State, type: Notice["type"], message: string): State {
  const noticed = state.noticed + 1;
  return { ...state, noticed, notices: [...state.notices, { id: `${noticed}`, type, message }] };
}

const PAGE_TYPES = new Set(PageEvent.events.map((def) => def.name));

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  const next =
    envelope && PAGE_TYPES.has(event.type)
      ? reducePage(state, event as PageEvent, envelope)
      : state;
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
