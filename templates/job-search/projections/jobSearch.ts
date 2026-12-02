import {
  BOT_SESSION_RUN_TYPE,
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  endedStepLine,
  eventUnion,
  ExecuteCliCommand,
  projection,
  RunStarted,
  startedStepLine,
  type Envelope,
  type StepLine,
} from "stelisjs/events";
import { z } from "zod";
import * as commands from "../commands/commands.ts";
import {
  JobAdChecked,
  JobAdFound,
  JobAdStatusSet,
  JobThreadOpened,
  ScenarioStarted,
  SearchRunStarted,
  SearchSaved,
  WorkflowStarted,
} from "../events/events.ts";
import {
  BotStageStart,
  isCliStage,
  RESEARCHER,
  type StepStatus,
  type Thread,
} from "../events/schema.ts";

export const JobSearchEvent = eventUnion(
  SearchSaved,
  SearchRunStarted,
  JobAdFound,
  JobAdChecked,
  JobAdStatusSet,
  JobThreadOpened,
  WorkflowStarted,
  ScenarioStarted,
  commands.Compile,
  commands.Commit,
  ExecuteCliCommand,
  CommandHandled,
  CommandFailed,
  CommandRejected,
  RunStarted,
  ChannelSystemMessagePosted,
  ChannelMessageSent,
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

export interface Step {
  stepId: string;
  stage: string;
  status: StepStatus;
  startedAt: string;
  endedAt?: string;
  bot?: string;
  prompt?: string;
  message?: string;
  messageId?: string;
  output?: string;
  runId?: string;
  lines: StepLine[];
}

export interface Job {
  jobNum: number;
  title: string;
  company: string;
  thread: Thread;
  directory: string;
  branch: string;
  worktree: string;
  workflow: string[];
  done: string[];
  scenario?: string;
  stages: string[];
  steps: Step[];
}

export type JobRunStatus = "new" | "running" | "failed" | "idle";

export interface JobSearchState {
  searches: Record<number, Search>;
  jobs: Record<number, Job>;
  changes: number;
  unchecked: number;
}

export const initialJobSearch = (): JobSearchState => ({
  searches: {},
  jobs: {},
  changes: 0,
  unchecked: 0,
});

export function nextStage(job: Job, stage: string): string | undefined {
  const at = job.stages.indexOf(stage);
  return at === -1 ? undefined : job.stages[at + 1];
}

export const currentStep = (job: Job): Step | undefined => job.steps.at(-1);

export function nextScenario(job: Job): string | undefined {
  const at =
    job.scenario === undefined ? -1 : job.workflow.indexOf(job.scenario);
  return at === -1 ? undefined : job.workflow[at + 1];
}

export function statusOf(job: Job | undefined): JobRunStatus {
  if (job?.scenario === undefined) {
    return "new";
  }
  const current = currentStep(job);
  if (current === undefined || current.status === "running") {
    return "running";
  }
  if (current.status === "failed") {
    return "failed";
  }
  return nextStage(job, current.stage) !== undefined ||
    nextScenario(job) !== undefined
    ? "running"
    : "idle";
}

export const jobOfStep = (
  state: JobSearchState,
  stepId: string | undefined,
): Job | undefined =>
  Object.values(state.jobs).find(({ steps }) =>
    steps.some((step) => step.stepId === stepId),
  );

export const jobOfThread = (
  state: JobSearchState,
  threadId: string | undefined,
): Job | undefined =>
  Object.values(state.jobs).find(({ thread }) => thread.threadId === threadId);

const StepTags = z.object({ jobNum: z.number(), stepId: z.string() });

const CLI_COMMANDS: string[] = [ExecuteCliCommand.name];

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
  return reduceEvent(changed, event, envelope);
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
          [jobNum]: {
            jobNum,
            ...opened,
            workflow: [],
            done: [],
            stages: [],
            steps: [],
          },
        },
      };
    }
    case "WorkflowStarted": {
      const { jobNum, scenarios } = event.payload;
      return updateJob(state, jobNum, (job) => ({
        ...job,
        workflow: scenarios,
      }));
    }
    case "ScenarioStarted": {
      const { jobNum, scenario, stages } = event.payload;
      return updateJob(state, jobNum, (job) => ({
        ...job,
        scenario,
        stages,
        done: job.done.filter((each) => each !== scenario),
        steps: [],
      }));
    }
    case "Compile":
    case "Commit": {
      const { jobNum } = event.payload;
      return updateJob(state, jobNum, (job) =>
        job.scenario === undefined
          ? job
          : {
              ...job,
              steps: [
                ...job.steps,
                {
                  stepId: envelope.id,
                  stage: event.type,
                  status: "running",
                  startedAt: time,
                  lines: [],
                },
              ],
            },
      );
    }
    case "stelis.ExecuteCliCommand": {
      const ref = StepTags.safeParse(event.payload.tags);
      const line = startedStepLine(envelope);
      return ref.success && line !== undefined
        ? updateStep(state, ref.data.stepId, (step) => ({
            ...step,
            lines: [...step.lines, line],
          }))
        : state;
    }
    case "stelis.CommandHandled":
    case "stelis.CommandFailed":
    case "stelis.CommandRejected": {
      const { command, commandId } = event.payload;
      if (CLI_COMMANDS.includes(command)) {
        return endLine(state, envelope);
      }
      if (!isCliStage(command)) {
        return state;
      }
      if (event.type === "stelis.CommandRejected") {
        const job = jobOfStep(state, commandId);
        return job === undefined
          ? state
          : updateJob(state, job.jobNum, (each) => ({
              ...each,
              steps: each.steps.filter(({ stepId }) => stepId !== commandId),
            }));
      }
      const failed = event.type === "stelis.CommandFailed";
      return updateStep(state, commandId, (step) => ({
        ...step,
        status: failed ? "failed" : "done",
        endedAt: time,
        ...(failed ? { output: event.payload.reason } : {}),
      }));
    }
    case "stelis.RunStarted": {
      const { runId, runType, tags } = event.payload;
      const ref = StepTags.safeParse(tags);
      if (ref.success) {
        return updateStep(state, ref.data.stepId, (step) => ({
          ...step,
          runId,
        }));
      }
      if (runType !== BOT_SESSION_RUN_TYPE) {
        return state;
      }
      const job = jobOfThread(state, String(tags["threadId"]));
      const step = job && currentStep(job);
      return step?.status === "running" && step.bot === tags["bot"]
        ? updateStep(state, step.stepId, (each) => ({ ...each, runId }))
        : state;
    }
    case "stelis.ChannelSystemMessagePosted": {
      const { messageId, threadId, content, mentions, data } = event.payload;
      const start = BotStageStart.safeParse(data);
      const job = jobOfThread(state, threadId);
      if (
        !start.success ||
        job === undefined ||
        job.jobNum !== start.data.jobNum ||
        isCliStage(start.data.stage)
      ) {
        return state;
      }
      return updateJob(state, job.jobNum, (each) => ({
        ...each,
        steps: [
          ...each.steps,
          {
            stepId: messageId,
            stage: start.data.stage,
            status: "running",
            startedAt: time,
            ...(mentions[0] === undefined ? {} : { bot: mentions[0] }),
            prompt: content,
            lines: [],
          },
        ],
      }));
    }
    case "stelis.ChannelMessageSent": {
      const { authorId, messageId, threadId, content, done } = event.payload;
      if (!done) {
        return state;
      }
      const search = Object.values(state.searches).find(
        ({ thread }) => thread.threadId === threadId,
      );
      if (search !== undefined && authorId === RESEARCHER) {
        return updateSearch(state, search.searchNum, (each) => ({
          ...each,
          running: false,
        }));
      }
      const job = jobOfThread(state, threadId);
      const step = job && currentStep(job);
      return step?.status === "running" && step.bot === authorId
        ? updateStep(state, step.stepId, (each) => ({
            ...each,
            status: "done",
            endedAt: time,
            message: content,
            messageId,
          }))
        : state;
    }
  }
}

function endLine(state: JobSearchState, outcome: Envelope): JobSearchState {
  for (const { steps } of Object.values(state.jobs)) {
    for (const { stepId, lines } of steps) {
      const ended = lines.map((line) => endedStepLine(line, outcome));
      if (ended.some((line, at) => line !== lines[at])) {
        return updateStep(state, stepId, (step) => ({ ...step, lines: ended }));
      }
    }
  }
  return state;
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

function updateJob(
  state: JobSearchState,
  jobNum: number,
  change: (job: Job) => Job,
): JobSearchState {
  const job = state.jobs[jobNum];
  return job === undefined
    ? state
    : { ...state, jobs: { ...state.jobs, [jobNum]: change(job) } };
}

function updateStep(
  state: JobSearchState,
  stepId: string,
  change: (step: Step) => Step,
): JobSearchState {
  const job = jobOfStep(state, stepId);
  return job === undefined
    ? state
    : updateJob(state, job.jobNum, (each) =>
        withDone({
          ...each,
          steps: each.steps.map((step) =>
            step.stepId === stepId ? change(step) : step,
          ),
        }),
      );
}

function withDone(job: Job): Job {
  const { scenario, done } = job;
  const current = currentStep(job);
  if (
    scenario === undefined ||
    done.includes(scenario) ||
    current?.status !== "done" ||
    nextStage(job, current.stage) !== undefined
  ) {
    return job;
  }
  return { ...job, done: [...done, scenario] };
}

export const jobSearchProjection = projection(JobSearchEvent, {
  initial: initialJobSearch,
  reduce: reduceJobSearch,
});
