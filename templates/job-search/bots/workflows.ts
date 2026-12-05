import { defineWorkflow } from "stelisjs";
import { AddJobWorktree, Commit, Compile } from "../commands/commands.ts";
import { JOB_WORKFLOW, JobRef, SEARCH_WORKFLOW } from "../events/schema.ts";
import { bots } from "../job-search.config.ts";

const { assistant, applicationWriter } = bots;

export const searchWorkflow = defineWorkflow({
  id: SEARCH_WORKFLOW,
  info: { name: "Search" },
  supervisor: assistant,
  parts: [
    {
      id: "find-ads",
      info: {
        name: "Find job ads",
        description:
          "The assistant looks for job ads that fit the active searches.",
      },
      stages: [
        {
          name: "FindAds",
          bot: assistant,
          message:
            "Run the active searches with the `job-search:find-ads` skill.",
        },
      ],
    },
    {
      id: "deduplicate",
      info: {
        name: "Deduplicate",
        description:
          "The assistant hides the new ads that repeat an older one.",
      },
      stages: [
        {
          name: "Deduplicate",
          bot: assistant,
          message: "Check the new ads with the `job-search:deduplicate` skill.",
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
          "The assistant writes what it finds about the company and what its employees say.",
      },
      stages: [
        {
          name: "Research",
          bot: assistant,
          message:
            "Research this job with the `job-search:research-job` skill.",
        },
      ],
    },
    {
      id: "tailor-cv",
      info: {
        name: "Tailor CV",
        description:
          "The assistant writes a CV for the job, then it is compiled and committed.",
      },
      stages: [
        {
          name: "WriteCv",
          bot: assistant,
          message: "Write a CV with the `job-search:tailor-cv` skill.",
        },
        Compile,
        Commit,
      ],
    },
    {
      id: "answer-form",
      info: {
        name: "Answer form questions",
        description:
          "The application writer answers the questions of the application form.",
      },
      requires: ["research-job"],
      stages: [
        {
          name: "AnswerForm",
          bot: applicationWriter,
          message:
            "Answer the application form with the `job-search:answer-form` skill.",
        },
      ],
    },
  ],
});
