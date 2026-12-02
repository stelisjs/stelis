import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListScenarios } from "../../commands/commands.ts";

export default {
  description:
    "lists the scenarios of a job and of a search in their order, with their stages and what their bots are doing",
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  const { scenarios, searchScenarios } = await dispatch(ListScenarios, {});
  const listed = (each: typeof scenarios) =>
    each.map(({ id, info: { name }, stages }) => ({ id, name, stages }));
  expect(listed(searchScenarios)).toEqual([
    {
      id: "find-ads",
      name: "Find job ads",
      stages: [
        {
          workflow: "find-ads",
          stage: "FindAds",
          bot: "researcher",
          info: { doing: "is looking for job ads" },
        },
      ],
    },
    {
      id: "deduplicate",
      name: "Deduplicate",
      stages: [
        {
          workflow: "deduplicate",
          stage: "Deduplicate",
          bot: "deduplicator",
          info: { doing: "is checking the new ads for duplicates" },
        },
      ],
    },
  ]);
  expect(listed(scenarios)).toEqual([
    {
      id: "research-job",
      name: "Deep research",
      stages: [
        {
          workflow: "research-job",
          stage: "Research",
          bot: "job-researcher",
          info: { doing: "is getting more details on the job" },
        },
      ],
    },
    {
      id: "tailor-cv",
      name: "Tailor CV",
      stages: [
        {
          workflow: "tailor-cv",
          stage: "WriteCv",
          bot: "cv-tailor",
          info: { doing: "is writing a CV for this job" },
        },
        { workflow: "tailor-cv", stage: "Compile" },
        { workflow: "tailor-cv", stage: "Commit" },
      ],
    },
    {
      id: "answer-form",
      name: "Answer form questions",
      stages: [
        {
          workflow: "answer-form",
          stage: "AnswerForm",
          bot: "application-writer",
          info: { doing: "is answering the application form" },
        },
      ],
    },
  ]);
}
