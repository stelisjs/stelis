import {
  eventUnion,
  type Envelope,
  type WorkflowDescription,
} from "stelisjs/events";
import type { z } from "zod";
import {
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
  SessionClosed,
  SessionWatched,
  WorkflowsRead,
} from "../../events/events.ts";
import {
  TREE_WIDTH,
  type JobAd,
  type JobAdsPage,
  type JobAdsView,
  type JobFile,
  type JobFileContent,
} from "../../events/schema.ts";
import {
  initialJobSearch,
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
  CommandFailed,
  NoticeDismissed,
  JobFilesRead,
  JobFileRead,
  JobFileOpened,
  FileTreeResized,
  SessionWatched,
  SessionClosed,
  WorkflowsRead,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface Notice {
  id: string;
  message: string;
}

export interface State extends JobSearchState, Route {
  view: JobAdsView;
  listed: JobAdsPage;
  hiddenColumns: string[];
  ads: Record<number, JobAd>;
  notices: Notice[];
  files: Record<number, JobFile[]>;
  contents: Record<number, Record<string, JobFileContent>>;
  opened: Record<number, Record<string, string>>;
  treeWidth: number;
  described: Record<string, WorkflowDescription>;
  watching?: string;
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
  notices: [],
  files: {},
  contents: {},
  opened: {},
  treeWidth: TREE_WIDTH.initial,
  described: {},
};

export const initialAt = (route: Route): State => ({ ...initial, ...route });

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
      : {
          ...state,
          ...reduceJobSearch(state, event as JobSearchEvent, envelope),
        };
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
    case "CommandFailed": {
      const { id, reason } = event.payload;
      const message = reason.trim().split("\n")[0] ?? "";
      return { ...state, notices: [...state.notices, { id, message }] };
    }
    case "WorkflowsRead":
      return {
        ...state,
        described: Object.fromEntries(
          event.payload.workflows.map((workflow) => [workflow.id, workflow]),
        ),
      };
    case "SessionWatched":
      return { ...state, watching: event.payload.runId };
    case "SessionClosed": {
      const { watching: _, ...closed } = state;
      return closed;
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
