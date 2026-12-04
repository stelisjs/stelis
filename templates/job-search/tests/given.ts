import {
  ChannelSystemMessagePosted,
  StageStarted,
  StartWorkflow,
  WorkflowStarted,
} from "stelisjs/events";
import {
  JobAdFound,
  JobThreadOpened,
  JobWorktreeAdded,
  SearchSaved,
} from "../events/events.ts";
import {
  JOB_RESEARCHER,
  JOBS_CHANNEL,
  RESEARCHER,
  SEARCHES_CHANNEL,
  type JobAdFields,
  type Thread,
} from "../events/schema.ts";

export const ad = (jobNum: number, fields: Partial<JobAdFields> = {}) =>
  JobAdFound.create({
    jobNum,
    url: `https://jobs.example.com/${jobNum}`,
    title: "Senior engineer",
    company: "Acme",
    location: "Zagreb",
    country: "HR",
    remote: "remote",
    seniority: "senior",
    employment: "full-time",
    stack: ["TypeScript"],
    source: "LinkedIn",
    summary: "Builds the collaborative editor of a writing platform.",
    description: "Build the collaborative **editor**.",
    ...fields,
  });

export const saved = (searchNum: number, active = true) =>
  SearchSaved.create({
    searchNum,
    name: `Search ${searchNum}`,
    criteria: "Senior TypeScript, remote in the EU",
    active,
  });

export const jobThreadMessage = (jobNum: number) => ({
  channelId: JOBS_CHANNEL,
  content: `Job #${jobNum}: Senior engineer at Acme`,
});

export const jobThread = (jobNum: number): Thread => ({
  channelId: JOBS_CHANNEL,
  threadId: `job-${jobNum}`,
});

const directory = (jobNum: number) => `${jobNum}-acme-senior-engineer`;

export const opened = (jobNum: number) => [
  JobWorktreeAdded.create({
    jobNum,
    title: "Senior engineer",
    company: "Acme",
    workspace: {
      directory: directory(jobNum),
      branch: `jobs/${directory(jobNum)}`,
      worktree: `/worktrees/${directory(jobNum)}`,
    },
  }),
  ChannelSystemMessagePosted.create({
    ...jobThreadMessage(jobNum),
    messageId: jobThread(jobNum).threadId,
    mentions: [],
  }),
  JobThreadOpened.create({ jobNum, thread: jobThread(jobNum) }),
];

export const startApplication = (jobNum: number, only?: string[]) =>
  StartWorkflow.create({
    channelId: JOBS_CHANNEL,
    workflow: "open-job",
    input: { jobNum, ...(only === undefined ? {} : { only }) },
  });

const research = { workflow: "research-job", stage: "Research" };

export const researching = (jobNum: number) => [
  WorkflowStarted.create({
    workflowRunId: `job-${jobNum}`,
    ...jobThread(jobNum),
    workflow: "job",
    stages: [{ ...research, bot: JOB_RESEARCHER }],
    input: { jobNum },
  }),
  ChannelSystemMessagePosted.create({
    ...jobThread(jobNum),
    messageId: `research-${jobNum}`,
    content: "@job-researcher research this job",
    mentions: [JOB_RESEARCHER],
    data: { ...research, status: "started" },
  }),
  StageStarted.create({
    workflowRunId: `job-${jobNum}`,
    ...research,
    stepId: `research-${jobNum}`,
    bot: JOB_RESEARCHER,
  }),
];

const findAds = { workflow: "find-ads", stage: "FindAds" };

export const searching = [
  WorkflowStarted.create({
    workflowRunId: "search",
    channelId: SEARCHES_CHANNEL,
    workflow: "search",
    stages: [{ ...findAds, bot: RESEARCHER }],
    input: {},
  }),
  ChannelSystemMessagePosted.create({
    channelId: SEARCHES_CHANNEL,
    messageId: "find-ads",
    content: "@researcher run the active searches",
    mentions: [RESEARCHER],
    data: { ...findAds, status: "started" },
  }),
  StageStarted.create({
    workflowRunId: "search",
    ...findAds,
    stepId: "find-ads",
    bot: RESEARCHER,
  }),
];
