import { eventUnion, StepExited, type Envelope } from "stelisjs/events";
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
  SidebarOptionsChanged,
} from "../../events/events.ts";
import type {
  ClaudeOptions,
  DiffStat,
  Page,
  Repository,
  ScenarioScreenshots,
  SidebarOptions,
} from "../../events/schema.ts";
import {
  initial as noIssues,
  reduceIssues,
  IssueEvent,
  MERGED,
  type Issues,
} from "../../projections/issuesProjection.ts";

export const StoreEvent = eventUnion(
  IssueEvent,
  RepositoryRead,
  DiffRead,
  ScreenshotsRead,
  ScreenshotRead,
  IssueSelected,
  IssueViewClosed,
  CommandFailed,
  NoticeDismissed,
  SidebarOptionsChanged,
  StepExited,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface RunView {
  running: boolean;
  command?: string;
}

export interface Notice {
  id: string;
  type: "error" | "info";
  message: string;
}

export interface IssueScreenshots {
  scenarios: ScenarioScreenshots[];
  images: Record<string, string>;
}

export interface State extends Issues {
  runs: Record<string, RunView>;
  repository?: Repository;
  diffs: Record<number, DiffStat>;
  screenshots: Record<number, IssueScreenshots>;
  selected?: number;
  page?: Page;
  stage?: string;
  stepId?: string;
  notices: Notice[];
  noticed: number;
  claude: ClaudeOptions;
  workflow?: string;
  sidebar: SidebarOptions;
}

export const initial: State = {
  ...noIssues(),
  runs: {},
  diffs: {},
  screenshots: {},
  notices: [],
  noticed: 0,
  claude: {},
  sidebar: { grouped: true },
};

const CLOSED = { selected: undefined, page: undefined, stage: undefined, stepId: undefined };

function notify(state: State, type: Notice["type"], message: string): State {
  const noticed = state.noticed + 1;
  return { ...state, noticed, notices: [...state.notices, { id: `${noticed}`, type, message }] };
}

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  const next =
    envelope && ISSUE_TYPES.has(event.type)
      ? { ...state, ...reduceIssues(state, event as IssueEvent, envelope) }
      : state;
  switch (event.type) {
    case "WorktreeCreated":
    case "IssueStarted": {
      const { claude, workflow } = event.payload;
      return { ...next, claude, workflow: workflow.id };
    }
    case "IssueDeleted":
      return event.payload.issueNum === state.selected
        ? notify({ ...next, ...CLOSED }, "info", `Issue #${event.payload.issueNum} was deleted.`)
        : next;
    case "stelis.RunStarted": {
      const { runId, tags } = event.payload;
      const command = typeof tags["command"] === "string" ? tags["command"] : undefined;
      return { ...next, runs: { ...next.runs, [runId]: { running: true, command } } };
    }
    case "stelis.StepExited":
    case "stelis.RunFailed": {
      const { runId } = event.payload;
      const run = next.runs[runId];
      return run ? { ...next, runs: { ...next.runs, [runId]: { ...run, running: false } } } : next;
    }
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
      return notify(state, reason === MERGED ? "info" : "error", reason);
    }
    case "NoticeDismissed":
      return { ...state, notices: state.notices.filter(({ id }) => id !== event.payload.id) };
    case "SidebarOptionsChanged":
      return { ...state, sidebar: { ...state.sidebar, ...event.payload } };
    default:
      return next;
  }
}
