import { defineWorkflow } from "stelisjs";
import { RunAgentSession } from "stelisjs/events";
import {
  AddJobAd,
  AddJobWorktree,
  CheckJobAd,
  Commit,
  Compile,
  GetJobAd,
  ListSearches,
  ListUncheckedJobAds,
  SaveSearch,
  SearchJobAds,
} from "../commands/commands.ts";
import {
  CV_WORKFLOW,
  JOB_WORKFLOW,
  JobRef,
  SEARCH_WORKFLOW,
} from "../events/schema.ts";
import { assistant } from "./bots.ts";

const IN_THE_JOB =
  "Read the job with `GetJobAd`. You work in the job's worktree.";

export const cvWorkflow = defineWorkflow({
  id: CV_WORKFLOW,
  info: { name: "Read CV" },
  supervisor: assistant,
  parts: [
    {
      id: "plan-searches",
      info: {
        name: "Plan searches",
        description: "Reads the CV and saves the searches that fit it.",
      },
      stages: [
        {
          name: "PlanSearches",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [ListSearches.name, SaveSearch.name],
            prompt:
              "Turn the CV into searches with the `job-search:plan-searches` skill.",
          },
        },
      ],
    },
  ],
});

export const searchWorkflow = defineWorkflow({
  id: SEARCH_WORKFLOW,
  info: { name: "Search" },
  supervisor: assistant,
  parts: [
    {
      id: "find-ads",
      info: {
        name: "Find job ads",
        description: "Looks for job ads that fit the active searches.",
      },
      stages: [
        {
          name: "FindAds",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [
              AddJobAd.name,
              SearchJobAds.name,
              ListSearches.name,
              ListUncheckedJobAds.name,
              CheckJobAd.name,
            ],
            prompt:
              "Run the active searches with the `job-search:find-ads` skill.",
          },
        },
      ],
    },
    {
      id: "deduplicate",
      info: {
        name: "Deduplicate",
        description: "Hides the new ads that repeat an older one.",
      },
      stages: [
        {
          name: "Deduplicate",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [
              AddJobAd.name,
              SearchJobAds.name,
              ListSearches.name,
              ListUncheckedJobAds.name,
              CheckJobAd.name,
            ],
            prompt:
              "Check the new ads with the `job-search:deduplicate` skill.",
          },
        },
      ],
    },
  ],
});

export const jobWorkflow = defineWorkflow({
  id: JOB_WORKFLOW,
  info: { name: "Application" },
  input: JobRef,
  supervisor: assistant,
  parts: [
    {
      id: "worktree",
      info: { name: "Add job worktree" },
      stages: [AddJobWorktree],
    },
    {
      id: "research-job",
      info: {
        name: "Deep research",
        description:
          "Writes what it finds about the company and what its employees say.",
      },
      stages: [
        {
          name: "Research",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [GetJobAd.name],
            allowedTools: ["Bash(typst:*)"],
            prompt: `Research this job with the \`job-search:research-job\` skill. ${IN_THE_JOB}`,
          },
        },
      ],
    },
    {
      id: "tailor-cv",
      info: {
        name: "Tailor CV",
        description: "Writes a CV for the job, then compiles and commits it.",
      },
      stages: [
        {
          name: "WriteCv",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [GetJobAd.name],
            allowedTools: ["Bash(typst:*)"],
            prompt: `Write a CV with the \`job-search:tailor-cv\` skill. ${IN_THE_JOB}`,
          },
        },
        Compile,
        Commit,
      ],
    },
    {
      id: "answer-form",
      info: {
        name: "Answer form questions",
        description: "Answers the questions of the application form.",
      },
      requires: ["research-job"],
      stages: [
        {
          name: "AnswerForm",
          command: RunAgentSession,
          payload: {
            agent: "claude",
            model: "opus",
            effort: "medium",
            permissionMode: "dontAsk",
            tools: [GetJobAd.name],
            allowedTools: ["Bash(typst:*)"],
            prompt: `Answer the application form with the \`job-search:answer-form\` skill. ${IN_THE_JOB}`,
          },
        },
      ],
    },
  ],
});
