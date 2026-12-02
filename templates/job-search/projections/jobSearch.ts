import {
  currentThreadStep,
  eventUnion,
  foldThreadWorkflows,
  projection,
  threadWorkflowEntries,
  threadWorkflowOf,
  type Envelope,
  type ThreadStep,
  type ThreadWorkflowRun,
  type ThreadWorkflows,
} from "stelisjs/events";
import type { z } from "zod";
import {
  JobAdChecked,
  JobAdFound,
  JobAdStatusSet,
  JobThreadOpened,
  SearchRunStarted,
  SearchSaved,
} from "../events/events.ts";
import { RESEARCHER, type Thread } from "../events/schema.ts";

export const JobSearchEvent = eventUnion(
  SearchSaved,
  SearchRunStarted,
  JobAdFound,
  JobAdChecked,
  JobAdStatusSet,
  JobThreadOpened,
  ...threadWorkflowEntries,
);
export type JobSearchEvent = z.infer<typeof JobSearchEvent>;

export interface Search {
  searchNum: number;
  name: string;
  criteria: string;
  active: boolean;
  thread: Thread;
  running: boolean;
  lastRunAt?: string;
}

export interface Job {
  jobNum: number;
  title: string;
  company: string;
  thread: Thread;
  directory: string;
  branch: string;
  worktree: string;
}

export type JobRunStatus = "new" | "running" | "failed" | "idle";

export interface JobSearchState {
  searches: Record<number, Search>;
  jobs: Record<number, Job>;
  workflows: ThreadWorkflows;
  changes: number;
  unchecked: number;
}

export const initialJobSearch = (): JobSearchState => ({
  searches: {},
  jobs: {},
  workflows: {},
  changes: 0,
  unchecked: 0,
});

type Workflows = Pick<JobSearchState, "workflows">;

export const workflowOf = (
  state: Workflows,
  job: Pick<Job, "thread"> | undefined,
): ThreadWorkflowRun | undefined =>
  threadWorkflowOf(state.workflows, job?.thread.threadId);

export const currentStep = (
  state: Workflows,
  job: Pick<Job, "thread"> | undefined,
): ThreadStep | undefined => currentThreadStep(workflowOf(state, job));

export function statusOf(
  state: Workflows,
  job: Pick<Job, "thread"> | undefined,
): JobRunStatus {
  const run = workflowOf(state, job);
  if (run === undefined) {
    return "new";
  }
  return run.status === "succeeded" || run.stopped ? "idle" : run.status;
}

export const jobOfThread = (
  state: JobSearchState,
  threadId: string | undefined,
): Job | undefined =>
  Object.values(state.jobs).find(({ thread }) => thread.threadId === threadId);

const workflowEntries = new Set<string>(
  threadWorkflowEntries.map(({ name }) => name),
);

const counted = new Set<string>([
  JobAdFound.name,
  JobAdChecked.name,
  JobAdStatusSet.name,
]);

export function reduceJobSearch(
  state: JobSearchState,
  event: JobSearchEvent,
  envelope: Envelope,
): JobSearchState {
  const changed = counted.has(event.type)
    ? { ...state, changes: state.changes + 1 }
    : state;
  const folded = workflowEntries.has(event.type)
    ? {
        ...changed,
        workflows: foldThreadWorkflows(changed.workflows, envelope),
      }
    : changed;
  return reduceEvent(folded, event, envelope);
}

function reduceEvent(
  state: JobSearchState,
  event: JobSearchEvent,
  envelope: Envelope,
): JobSearchState {
  const time = envelope.timestamp.toISOString();
  switch (event.type) {
    case "SearchSaved": {
      const { searchNum, ...saved } = event.payload;
      const search = state.searches[searchNum];
      return {
        ...state,
        searches: {
          ...state.searches,
          [searchNum]: { running: false, ...search, ...saved, searchNum },
        },
      };
    }
    case "SearchRunStarted": {
      const { searchNum } = event.payload;
      return updateSearch(state, searchNum, (search) => ({
        ...search,
        running: true,
        lastRunAt: time,
      }));
    }
    case "JobAdFound":
      return { ...state, unchecked: state.unchecked + 1 };
    case "JobAdChecked":
      return { ...state, unchecked: Math.max(0, state.unchecked - 1) };
    case "JobAdStatusSet":
      return state;
    case "JobThreadOpened": {
      const { jobNum, ...opened } = event.payload;
      return {
        ...state,
        jobs: {
          ...state.jobs,
          [jobNum]: { jobNum, ...opened },
        },
      };
    }
    case "stelis.ChannelMessageSent": {
      const { authorId, threadId, done } = event.payload;
      const search = Object.values(state.searches).find(
        ({ thread }) => thread.threadId === threadId,
      );
      return done && search !== undefined && authorId === RESEARCHER
        ? updateSearch(state, search.searchNum, (each) => ({
            ...each,
            running: false,
          }))
        : state;
    }
    default:
      return state;
  }
}

function updateSearch(
  state: JobSearchState,
  searchNum: number,
  change: (search: Search) => Search,
): JobSearchState {
  const search = state.searches[searchNum];
  return search === undefined
    ? state
    : {
        ...state,
        searches: { ...state.searches, [searchNum]: change(search) },
      };
}

export const jobSearchProjection = projection(JobSearchEvent, {
  initial: initialJobSearch,
  reduce: reduceJobSearch,
});
