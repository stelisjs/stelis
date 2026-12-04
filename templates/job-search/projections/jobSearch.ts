import {
  currentStep as currentStepOf,
  eventUnion,
  foldWorkflows,
  projection,
  workflowEntries,
  workflowIn,
  type Envelope,
  type WorkflowStep,
  type WorkflowRun,
  type WorkflowRuns,
} from "stelisjs/events";
import type { z } from "zod";
import {
  JobAdChecked,
  JobAdFound,
  JobAdStatusSet,
  JobThreadOpened,
  JobWorktreeAdded,
  SearchSaved,
} from "../events/events.ts";
import {
  SEARCHES_CHANNEL,
  type Thread,
  type Workspace,
} from "../events/schema.ts";

export const JobSearchEvent = eventUnion(
  SearchSaved,
  JobAdFound,
  JobAdChecked,
  JobAdStatusSet,
  JobWorktreeAdded,
  JobThreadOpened,
  ...workflowEntries,
);
export type JobSearchEvent = z.infer<typeof JobSearchEvent>;

export interface Search {
  searchNum: number;
  name: string;
  criteria: string;
  active: boolean;
}

export interface Job {
  jobNum: number;
  title: string;
  company: string;
  workspace: Workspace;
  thread?: Thread;
}

export type JobRunStatus = "new" | "running" | "failed" | "idle";

export interface JobSearchState {
  searches: Record<number, Search>;
  jobs: Record<number, Job>;
  workflows: WorkflowRuns;
  changes: number;
}

export const initialJobSearch = (): JobSearchState => ({
  searches: {},
  jobs: {},
  workflows: {},
  changes: 0,
});

type Workflows = Pick<JobSearchState, "workflows">;

export const workflowOf = (
  state: Workflows,
  job: Pick<Job, "thread"> | undefined,
): WorkflowRun | undefined => workflowIn(state.workflows, job?.thread);

export const searchRunOf = (state: Workflows): WorkflowRun | undefined =>
  workflowIn(state.workflows, { channelId: SEARCHES_CHANNEL });

export const currentStep = (
  state: Workflows,
  job: Pick<Job, "thread"> | undefined,
): WorkflowStep | undefined => currentStepOf(workflowOf(state, job));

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
  Object.values(state.jobs).find(({ thread }) => thread?.threadId === threadId);

const workflowTypes = new Set<string>(workflowEntries.map(({ name }) => name));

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
  const folded = workflowTypes.has(event.type)
    ? {
        ...changed,
        workflows: foldWorkflows(changed.workflows, envelope),
      }
    : changed;
  return reduceEvent(folded, event);
}

function reduceEvent(
  state: JobSearchState,
  event: JobSearchEvent,
): JobSearchState {
  switch (event.type) {
    case "SearchSaved":
      return {
        ...state,
        searches: {
          ...state.searches,
          [event.payload.searchNum]: event.payload,
        },
      };
    case "JobWorktreeAdded": {
      const { jobNum } = event.payload;
      return {
        ...state,
        jobs: { ...state.jobs, [jobNum]: event.payload },
      };
    }
    case "JobThreadOpened": {
      const { jobNum, thread } = event.payload;
      const job = state.jobs[jobNum];
      return job === undefined
        ? state
        : {
            ...state,
            jobs: { ...state.jobs, [jobNum]: { ...job, thread } },
          };
    }
    default:
      return state;
  }
}

export const jobSearchProjection = projection(JobSearchEvent, {
  initial: initialJobSearch,
  reduce: reduceJobSearch,
});
