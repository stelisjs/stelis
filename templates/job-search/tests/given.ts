import {
  ChannelSystemMessagePosted,
  ThreadStageStarted,
  ThreadWorkflowStarted,
} from "stelisjs/events";
import { JobAdFound, JobThreadOpened, SearchSaved } from "../events/events.ts";
import {
  JOB_RESEARCHER,
  JOBS_CHANNEL,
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

export const searchThread = (searchNum: number): Thread => ({
  channelId: SEARCHES_CHANNEL,
  threadId: `search-${searchNum}`,
});

export const saved = (searchNum: number, active = true) => [
  ChannelSystemMessagePosted.create({
    channelId: SEARCHES_CHANNEL,
    messageId: searchThread(searchNum).threadId,
    content: `Search #${searchNum}`,
    mentions: [],
  }),
  SearchSaved.create({
    searchNum,
    name: `Search ${searchNum}`,
    criteria: "Senior TypeScript, remote in the EU",
    active,
    thread: searchThread(searchNum),
  }),
];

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
  ChannelSystemMessagePosted.create({
    ...jobThreadMessage(jobNum),
    messageId: jobThread(jobNum).threadId,
    mentions: [],
  }),
  JobThreadOpened.create({
    jobNum,
    thread: jobThread(jobNum),
    title: "Senior engineer",
    company: "Acme",
    directory: directory(jobNum),
    branch: `jobs/${directory(jobNum)}`,
    worktree: `/worktrees/${directory(jobNum)}`,
  }),
];

const research = { workflow: "research-job", stage: "Research" };

export const researching = (jobNum: number) => [
  ThreadWorkflowStarted.create({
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
  ThreadStageStarted.create({
    ...jobThread(jobNum),
    ...research,
    stepId: `research-${jobNum}`,
    bot: JOB_RESEARCHER,
  }),
];
