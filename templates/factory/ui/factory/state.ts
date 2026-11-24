import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  DiffRead,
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
import { issueOfThread } from "../../projections/status.ts";
import type { Route } from "./route.ts";
import { firstLine } from "./view.ts";

export const StoreEvent = eventUnion(
  IssueEvent,
  IssueOpened,
  IssueClosed,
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
  noticed: number;
}

export const initial: State = {
  ...initialIssues(),
  diffs: {},
  scenarios: [],
  notices: [],
  noticed: 0,
};

const CLOSED: Required<Record<keyof Route | "thread", undefined>> = {
  selected: undefined,
  text: undefined,
  stepId: undefined,
  session: undefined,
  thread: undefined,
};

function notify(state: State, type: Notice["type"], message: string): State {
  const noticed = state.noticed + 1;
  return {
    ...state,
    noticed,
    notices: [...state.notices, { id: `${noticed}`, type, message }],
  };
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
            "info",
            `Issue #${issueNum} was deleted.`,
          )
        : next;
    }
    case "IssueOpened": {
      const { issueNum, text, stepId, session } = event.payload;
      return {
        ...next,
        ...CLOSED,
        selected: issueNum,
        text,
        stepId,
        session,
        thread: issueNum === next.selected ? next.thread : undefined,
      };
    }
    case "IssueClosed":
      return { ...next, ...CLOSED };
    case "ThreadOpened": {
      const { messageId } = event.payload;
      const issue = issueOfThread(next.issues, messageId);
      if (issue === undefined) {
        return { ...next, thread: messageId };
      }
      return issue.issueNum === next.selected
        ? { ...next, thread: undefined }
        : { ...next, ...CLOSED, selected: issue.issueNum };
    }
    case "DiffRead": {
      const { issueNum, files } = event.payload;
      return { ...next, diffs: { ...next.diffs, [issueNum]: files } };
    }
    case "ScenariosRead":
      return { ...next, scenarios: event.payload.scenarios };
    case "CommandFailed":
      return notify(next, "error", firstLine(event.payload.reason));
    case "NoticeDismissed":
      return {
        ...next,
        notices: next.notices.filter(({ id }) => id !== event.payload.id),
      };
    default:
      return next;
  }
}
