import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
  DraftOpened,
  IssueClosed,
  IssueOpened,
  NoticeDismissed,
  ScenariosRead,
  ThreadOpened,
} from "../../events/events.ts";
import type { FileDiff, ScenarioInfo } from "../../events/schema.ts";
import {
  initialIssues,
  IssueEvent,
  reduceIssues,
  type Issues,
} from "../../projections/issues.ts";
import type { Route } from "./route.ts";
import { firstLine } from "./view.ts";

export const StoreEvent = eventUnion(
  IssueEvent,
  IssueOpened,
  IssueClosed,
  DraftOpened,
  ThreadOpened,
  DiffRead,
  ScenariosRead,
  CommandFailed,
  NoticeDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface Notice {
  id: string;
  type: "error" | "info";
  message: string;
}

export interface State extends Issues, Route {
  thread?: string;
  diffs: Record<number, FileDiff[]>;
  scenarios: ScenarioInfo[];
  notices: Notice[];
}

export const initial: State = {
  ...initialIssues(),
  diffs: {},
  scenarios: [],
  notices: [],
};

const CLOSED: Required<Record<keyof Route, undefined>> = {
  selected: undefined,
  stepId: undefined,
  session: undefined,
  draft: undefined,
};

export const deletedNoticeId = (issueNum: number) => `IssueDeleted-${issueNum}`;

function notify(state: State, notice: Notice): State {
  return { ...state, notices: [...state.notices, notice] };
}

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

export function reduce(
  state: State,
  event: StoreEvent,
  envelope?: Envelope,
): State {
  const next =
    envelope && ISSUE_TYPES.has(event.type)
      ? { ...state, ...reduceIssues(state, event as IssueEvent, envelope) }
      : state;
  switch (event.type) {
    case "IssueDeleted": {
      const { issueNum } = event.payload;
      return issueNum === state.selected
        ? notify(
            { ...next, ...CLOSED },
            {
              id: deletedNoticeId(issueNum),
              type: "info",
              message: `Issue #${issueNum} was deleted.`,
            },
          )
        : next;
    }
    case "IssueOpened": {
      const { issueNum, stepId, session } = event.payload;
      return { ...next, ...CLOSED, selected: issueNum, stepId, session };
    }
    case "IssueClosed":
      return { ...next, ...CLOSED };
    case "DraftOpened":
      return { ...next, ...CLOSED, draft: true };
    case "ThreadOpened":
      return { ...next, thread: event.payload.messageId };
    case "DiffRead": {
      const { issueNum, files } = event.payload;
      return { ...next, diffs: { ...next.diffs, [issueNum]: files } };
    }
    case "ScenariosRead":
      return { ...next, scenarios: event.payload.scenarios };
    case "CommandFailed": {
      const { id, reason } = event.payload;
      return notify(next, { id, type: "error", message: firstLine(reason) });
    }
    case "NoticeDismissed":
      return {
        ...next,
        notices: next.notices.filter(({ id }) => id !== event.payload.id),
      };
    default:
      return next;
  }
}
