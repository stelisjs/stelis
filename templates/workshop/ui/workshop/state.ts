import { eventUnion, RunStarted } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  ErrorDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
} from "../../events/events.ts";
import type { ClaudeOptions, Repository, StageName, Step } from "../../events/schema.ts";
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
  IssueSelected,
  IssueViewClosed,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export type RunStatus = "running" | "exited";

export interface State extends Issues {
  runs: Record<string, RunStatus>;
  repository?: Repository;
  selected?: number;
  step?: Step;
  sessionNum?: number;
  stage?: StageName;
  error?: string;
  claude: ClaudeOptions;
}

export const initial: State = { ...noIssues(), runs: {}, claude: {} };

const CLOSED = { selected: undefined, step: undefined, sessionNum: undefined, stage: undefined };

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

export function reduce(state: State, event: StoreEvent): State {
  const next = ISSUE_TYPES.has(event.type)
    ? { ...state, ...reduceIssues(state, event as IssueEvent) }
    : state;
  switch (event.type) {
    case "ImplementationStarted":
      return { ...next, claude: event.payload.claude };
    case "IssueDeleted":
      return event.payload.issueNum === state.selected ? { ...next, ...CLOSED } : next;
    case "stelis.RunStarted":
      return { ...next, runs: { ...next.runs, [event.payload.runId]: "running" } };
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return next.runs[event.payload.runId]
        ? { ...next, runs: { ...next.runs, [event.payload.runId]: "exited" } }
        : next;
    case "RepositoryRead":
      return { ...state, repository: event.payload };
    case "IssueSelected": {
      const { issueNum, step, sessionNum, stage } = event.payload;
      return { ...state, selected: issueNum, step, sessionNum, stage };
    }
    case "IssueViewClosed":
      return { ...state, ...CLOSED };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    default:
      return next;
  }
}
