import {
  eventUnion,
  projection,
  StepExited,
  type Envelope,
} from "stelisjs/events";
import type { z } from "zod";
import { SidebarOptionsChanged } from "../events/events.ts";
import type { ClaudeOptions, SidebarOptions } from "../events/schema.ts";
import { IssueEvent } from "./issueProjection.ts";
import {
  initialList,
  reduceIssueList,
  type IssueList,
} from "./issueListProjection.ts";

export const PageEvent = eventUnion(
  IssueEvent,
  StepExited,
  SidebarOptionsChanged,
);
export type PageEvent = z.infer<typeof PageEvent>;

export interface RunView {
  running: boolean;
  command?: string;
}

export interface PageState extends IssueList {
  runs: Record<string, RunView>;
  claude: ClaudeOptions;
  workflow?: string;
  sidebar: SidebarOptions;
}

export const initialPage = (): PageState => ({
  ...initialList(),
  runs: {},
  claude: {},
  sidebar: { grouped: true, hideDone: false },
});

const ISSUE_TYPES = new Set(IssueEvent.events.map((def) => def.name));

export function reducePage<State extends PageState>(
  state: State,
  event: PageEvent,
  envelope: Envelope,
): State {
  const next = ISSUE_TYPES.has(event.type)
    ? { ...state, ...reduceIssueList(state, event as IssueEvent, envelope) }
    : state;
  switch (event.type) {
    case "WorktreeCreated":
    case "IssueStarted": {
      const { claude, workflow } = event.payload;
      return { ...next, claude, workflow: workflow.id };
    }
    case "stelis.RunStarted": {
      const { runId, tags } = event.payload;
      const command =
        typeof tags["command"] === "string" ? tags["command"] : undefined;
      return {
        ...next,
        runs: { ...next.runs, [runId]: { running: true, command } },
      };
    }
    case "stelis.StepExited":
    case "stelis.RunFailed": {
      const { runId } = event.payload;
      const run = next.runs[runId];
      return run
        ? {
            ...next,
            runs: { ...next.runs, [runId]: { ...run, running: false } },
          }
        : next;
    }
    case "SidebarOptionsChanged":
      return { ...next, sidebar: { ...next.sidebar, ...event.payload } };
    default:
      return next;
  }
}

export const page = projection(PageEvent, {
  initial: initialPage,
  reduce: reducePage,
});
