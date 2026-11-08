import { eventUnion, RunStarted, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
  SidebarOptionsChanged,
} from "../../events/events.ts";
import type {
  ClaudeOptions,
  DiffStat,
  Repository,
  SidebarOptions,
  Step,
} from "../../events/schema.ts";
import {
  initial as noIssues,
  reduceIssues,
  IssueEvent,
  type Issues,
} from "../../events/projection.ts";

export const StoreEvent = eventUnion(
  IssueEvent,
  RunStarted,
  RepositoryRead,
  DiffRead,
  IssueSelected,
  IssueViewClosed,
  CommandFailed,
  NoticeDismissed,
  SidebarOptionsChanged,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export type RunStatus = "running" | "exited";

export interface Notice {
  id: string;
  type: "error" | "info";
  message: string;
}

export interface State extends Issues {
  runs: Record<string, RunStatus>;
  repository?: Repository;
  diffs: Record<number, DiffStat>;
  selected?: number;
  step?: Step;
  sessionNum?: number;
  notices: Notice[];
  noticed: number;
  claude: ClaudeOptions;
  sidebar: SidebarOptions;
}

export const initial: State = {
  ...noIssues(),
  runs: {},
  diffs: {},
  notices: [],
  noticed: 0,
  claude: {},
  sidebar: { commits: true, graph: true, grouped: false },
};

const CLOSED = { selected: undefined, step: undefined, sessionNum: undefined };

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
    case "ImplementationStarted":
      return { ...next, claude: event.payload.claude };
    case "IssueDeleted":
      return event.payload.issueNum === state.selected
        ? notify({ ...next, ...CLOSED }, "info", `Issue #${event.payload.issueNum} was deleted.`)
        : next;
    case "stelis.RunStarted":
      return { ...next, runs: { ...next.runs, [event.payload.runId]: "running" } };
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return next.runs[event.payload.runId]
        ? { ...next, runs: { ...next.runs, [event.payload.runId]: "exited" } }
        : next;
    case "RepositoryRead":
      return { ...state, repository: event.payload };
    case "DiffRead": {
      const { issueNum, ...diff } = event.payload;
      return { ...state, diffs: { ...state.diffs, [issueNum]: diff } };
    }
    case "IssueSelected": {
      const { issueNum, step, sessionNum } = event.payload;
      return { ...state, selected: issueNum, step, sessionNum };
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
