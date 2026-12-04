import { defineWorkflow } from "stelisjs";
import {
  AddJobWorktree,
  Commit,
  Compile,
  OpenJobThread,
} from "../commands/commands.ts";
import { JobRef, JobStart } from "../events/schema.ts";
import { bots } from "../job-search.config.ts";

const { researcher, deduplicator, jobResearcher, cvTailor, applicationWriter } =
  bots;

export const searchWorkflow = defineWorkflow({
  id: "search",
  info: { name: "Search" },
  stages: [
    defineWorkflow({
      id: "find-ads",
      info: {
        name: "Find job ads",
        description:
          "The researcher looks for job ads that fit the active searches.",
      },
      stages: [
        {
          name: "FindAds",
          bot: researcher,
          message: "run the active searches",
          info: { started: "has started looking for job ads" },
        },
      ],
    }),
    defineWorkflow({
      id: "deduplicate",
      info: {
        name: "Deduplicate",
        description:
          "The deduplicator hides the new ads that repeat an older one.",
      },
      stages: [
        {
          name: "Deduplicate",
          bot: deduplicator,
          message: "check the new ads",
          info: { started: "has started checking the new ads for duplicates" },
        },
      ],
    }),
  ],
});

export const jobWorkflow = defineWorkflow({
  id: "job",
  info: { name: "Application" },
  input: JobRef,
  stages: [
    defineWorkflow({
      id: "research-job",
      info: {
        name: "Deep research",
        description:
          "The job researcher writes what it finds about the company and what its employees say.",
      },
      stages: [
        {
          name: "Research",
          bot: jobResearcher,
          message: "research this job",
          info: { started: "has started getting more details on the job" },
        },
      ],
    }),
    defineWorkflow({
      id: "tailor-cv",
      info: {
        name: "Tailor CV",
        description:
          "The CV tailor writes a CV for the job, then it is compiled and committed.",
      },
      stages: [
        {
          name: "WriteCv",
          bot: cvTailor,
          message: "write a cv",
          info: { started: "has started writing a CV for this job" },
        },
        Compile,
        Commit,
      ],
    }),
    defineWorkflow({
      id: "answer-form",
      info: {
        name: "Answer form questions",
        description:
          "The application writer answers the questions of the application form.",
      },
      stages: [
        {
          name: "AnswerForm",
          bot: applicationWriter,
          message: "answer the application form",
          info: { started: "has started answering the application form" },
        },
      ],
    }),
  ],
});

export const openJobWorkflow = defineWorkflow({
  id: "open-job",
  info: {
    name: "Start application",
    description:
      "Adds the job's worktree, then opens its thread, which starts the application there.",
  },
  input: JobStart,
  stages: [AddJobWorktree, OpenJobThread],
});
