import {
  RunAgentSession,
  StageStarted,
  WorkflowStarted,
} from "stelisjs/events";
import { StartApplication } from "../commands/commands.ts";
import { JobAdFound, JobWorktreeAdded, SearchSaved } from "../events/events.ts";
import {
  JOB_WORKFLOW,
  SEARCH_WORKFLOW,
  type JobAdFields,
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

const directory = (jobNum: number) => `${jobNum}-acme-senior-engineer`;

export const worktreeAdded = (jobNum: number) =>
  JobWorktreeAdded.create({
    jobNum,
    title: "Senior engineer",
    company: "Acme",
    workspace: {
      directory: directory(jobNum),
      branch: `jobs/${directory(jobNum)}`,
      worktree: `/worktrees/${directory(jobNum)}`,
    },
  });

export const startApplication = (jobNum: number) =>
  StartApplication.create({ jobNum });

const research = {
  part: "research-job",
  stage: "Research",
  command: RunAgentSession.name,
};

export const researching = (jobNum: number) => [
  WorkflowStarted.create({
    workflowRunId: `job-${jobNum}`,
    key: String(jobNum),
    title: `Job #${jobNum}: Senior engineer at Acme`,
    workflow: JOB_WORKFLOW,
    parts: [{ id: research.part, requires: ["worktree"] }],
    stages: [research],
    input: { jobNum },
  }),
  StageStarted.create({
    workflowRunId: `job-${jobNum}`,
    workflow: JOB_WORKFLOW,
    key: String(jobNum),
    ...research,
    stepId: `research-${jobNum}`,
  }),
];

const findAds = {
  part: "find-ads",
  stage: "FindAds",
  command: RunAgentSession.name,
};

export const searching = [
  WorkflowStarted.create({
    workflowRunId: "search",
    key: "search",
    title: "Search",
    workflow: SEARCH_WORKFLOW,
    parts: [{ id: findAds.part, requires: [] }],
    stages: [findAds],
    input: {},
  }),
  StageStarted.create({
    workflowRunId: "search",
    workflow: SEARCH_WORKFLOW,
    key: "search",
    ...findAds,
    stepId: "find-ads",
  }),
];
