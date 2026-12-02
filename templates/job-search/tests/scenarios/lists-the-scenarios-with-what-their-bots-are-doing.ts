import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListScenarios } from "../../commands/commands.ts";

export default {
  description:
    "lists the scenarios in their order with their stages and what their bots are doing",
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  const { scenarios } = await dispatch(ListScenarios, {});
  expect(
    scenarios.map(({ id, info: { name }, stages }) => ({ id, name, stages })),
  ).toEqual([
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
