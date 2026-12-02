import { defineThreadWorkflow } from "stelisjs";
import { Commit, Compile } from "../commands/commands.ts";
import { JobRef } from "../events/schema.ts";
import { bots } from "../job-search.config.ts";

const { jobResearcher, cvTailor, applicationWriter } = bots;

export const jobWorkflow = defineThreadWorkflow({
  id: "job",
  input: JobRef,
  stages: [
    defineThreadWorkflow({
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
          info: { doing: "is getting more details on the job" },
        },
      ],
    }),
    defineThreadWorkflow({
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
          info: { doing: "is writing a CV for this job" },
        },
        Compile,
        Commit,
      ],
    }),
    defineThreadWorkflow({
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
          info: { doing: "is answering the application form" },
        },
      ],
    }),
  ],
});
