import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListScenarios } from "../../commands/commands.ts";

export default {
  description:
    "lists the scenarios in their order with the file each opens and what its bots are doing",
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  const { scenarios } = await dispatch(ListScenarios, {});
  expect(
    scenarios.map(({ id, name, stages, file, doing }) => ({
      id,
      name,
      stages,
      file,
      doing,
    })),
  ).toEqual([
    {
      id: "research-job",
      name: "Deep research",
      stages: ["Research"],
      file: "research/company.md",
      doing: { Research: "is getting more details on the job" },
    },
    {
      id: "tailor-cv",
      name: "Tailor CV",
      stages: ["WriteCv", "Compile", "Commit"],
      file: "cv/cv.pdf",
      doing: { WriteCv: "is writing a CV for this job" },
    },
    {
      id: "answer-form",
      name: "Answer form questions",
      stages: ["AnswerForm"],
      file: "application/answers.md",
      doing: { AnswerForm: "is answering the application form" },
    },
  ]);
}
