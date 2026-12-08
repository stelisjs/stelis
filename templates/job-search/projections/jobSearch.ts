import {
  ChannelOpened,
  eventUnion,
  foldWorkflows,
  latestRun,
  projection,
  workflowEntries,
  type Envelope,
  type WorkflowRun,
  type WorkflowRuns,
} from "stelisjs/events";
import type { z } from "zod";
import {
  CvUploaded,
  JobAdChecked,
  JobAdFound,
  JobAdInterestSet,
  JobAdStatusSet,
  JobWorktreeAdded,
  SearchSaved,
} from "../events/events.ts";
import {
  ASSISTANT,
  CV_WORKFLOW,
  JOB_WORKFLOW,
  SEARCH_WORKFLOW,
  type Workspace,
} from "../events/schema.ts";

export const JobSearchEvent = eventUnion(
  SearchSaved,
  CvUploaded,
  JobAdFound,
  JobAdChecked,
  JobAdStatusSet,
  JobAdInterestSet,
  JobWorktreeAdded,
  ChannelOpened,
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
}

export type JobRunStatus = "new" | "running" | "failed" | "idle";

export interface Cv {
  path: string;
  filename: string;
}

export interface JobSearchState {
  cv?: Cv;
  searches: Record<number, Search>;
  jobs: Record<number, Job>;
  workflows: WorkflowRuns;
  assistantChannel?: string;
  changes: number;
}

export const initialJobSearch = (): JobSearchState => ({
  searches: {},
  jobs: {},
  workflows: {},
  changes: 0,
});

type Workflows = Pick<JobSearchState, "workflows">;

type JobKey = Pick<Job, "jobNum">;

export const workflowOf = (
  state: Workflows,
  job: JobKey | undefined,
): WorkflowRun | undefined =>
  job === undefined
    ? undefined
    : latestRun(state.workflows, {
        workflow: JOB_WORKFLOW,
        key: String(job.jobNum),
      });

const lastRunOf = (state: Workflows, workflow: string) =>
  Object.values(state.workflows).findLast((run) => run.workflow === workflow);

export const searchRunOf = (state: Workflows): WorkflowRun | undefined =>
  lastRunOf(state, SEARCH_WORKFLOW);

export const cvRunOf = (state: Workflows): WorkflowRun | undefined =>
  lastRunOf(state, CV_WORKFLOW);

export function statusOf(
  state: Workflows,
  job: JobKey | undefined,
): JobRunStatus {
  const run = workflowOf(state, job);
  if (run === undefined) {
    return "new";
  }
  return run.status === "succeeded" || run.stopped ? "idle" : run.status;
}

const workflowTypes = new Set<string>(workflowEntries.map(({ name }) => name));

const counted = new Set<string>([
  JobAdFound.name,
  JobAdChecked.name,
  JobAdStatusSet.name,
  JobAdInterestSet.name,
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
    case "CvUploaded":
      return { ...state, cv: event.payload };
    case "JobWorktreeAdded": {
      const { jobNum } = event.payload;
      return {
        ...state,
        jobs: { ...state.jobs, [jobNum]: event.payload },
      };
    }
    case "stelis.ChannelOpened": {
      const { channelId, direct, bots } = event.payload;
      return direct && bots.some(({ bot }) => bot === ASSISTANT)
        ? { ...state, assistantChannel: channelId }
        : state;
    }
    default:
      return state;
  }
}

export const jobSearchProjection = projection(JobSearchEvent, {
  initial: initialJobSearch,
  reduce: reduceJobSearch,
});
