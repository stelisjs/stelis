import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
  MergeCheckRead,
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
  SidebarOptionsChanged,
} from "../../events/events.ts";
import type {
  ClaudeOptions,
  DiffStat,
  MergeCheck,
  Page,
  Repository,
  SidebarOptions,
} from "../../events/schema.ts";
import {
  initial as noIssues,
  reduceIssues,
  IssueEvent,
  type Issues,
} from "../../events/projection.ts";

export const StoreEvent = eventUnion(
  IssueEvent,
  RepositoryRead,
  DiffRead,
  MergeCheckRead,
  IssueSelected,
  IssueViewClosed,
  CommandFailed,
  NoticeDismissed,
  SidebarOptionsChanged,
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

export interface State extends Issues {
  runs: Record<string, RunView>;
  repository?: Repository;
  diffs: Record<number, DiffStat>;
  mergeChecks: Record<number, MergeCheck>;
  selected?: number;
  page?: Page;
  stepId?: string;
  notices: Notice[];
  noticed: number;
  claude: ClaudeOptions;
  sidebar: SidebarOptions;
}

export const initial: State = {
  ...noIssues(),
  runs: {},
  diffs: {},
  mergeChecks: {},
  notices: [],
  noticed: 0,
  claude: {},
  sidebar: { commits: true, grouped: false },
};

const CLOSED = { selected: undefined, page: undefined, stepId: undefined };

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
      return { ...next, claude: event.payload.claude };
    case "IssueDeleted":
      return event.payload.issueNum === state.selected
        ? notify({ ...next, ...CLOSED }, "info", `Issue #${event.payload.issueNum} was deleted.`)
        : next;
    case "stelis.RunStarted": {
      const { runId, tags } = event.payload;
      const command = typeof tags["command"] === "string" ? tags["command"] : undefined;
      return { ...next, runs: { ...next.runs, [runId]: { running: true, command } } };
    }
    case "stelis.RunSucceeded":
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
    case "MergeCheckRead": {
      const { issueNum, ...check } = event.payload;
      return { ...state, mergeChecks: { ...state.mergeChecks, [issueNum]: check } };
    }
    case "IssueSelected": {
      const { issueNum, page, stepId } = event.payload;
      return { ...state, selected: issueNum, page, stepId };
    }
    case "IssueViewClosed":
      return { ...state, ...CLOSED };
    case "CommandFailed":
      return notify(state, "error", event.payload.reason);
    case "NoticeDismissed":
      return { ...state, notices: state.notices.filter(({ id }) => id !== event.payload.id) };
    case "SidebarOptionsChanged":
      return { ...state, sidebar: { ...state.sidebar, ...event.payload } };
    default:
      return next;
  }
}
