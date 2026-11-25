import { expect } from "vitest";
import { state, type Scenario, type TestStep } from "stelisjs/testing";
import { Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing, type Script } from "../steps.ts";

const commandsByRun = new Map<string, string>();
const pass = passing();

export const steps: Script = (step: TestStep) => {
  commandsByRun.set(step.runId, step.command);
  return pass(step);
};

export default {
  description:
    "runs the Implement session on the model its scenario names, with no plan, simplify or review",
  given: [...started(1, "implement-opus"), ...started(2, "implement-fable")],
  when: [Setup.create({ issueNum: 1 }), Setup.create({ issueNum: 2 })],
  expectProjection: [
    issues,
    {
      issues: Object.fromEntries(
        [1, 2].map((issueNum) => [
          issueNum,
          {
            steps: [
              { stage: "Setup", status: "done" },
              { stage: "Implement", status: "done" },
              { stage: "Format", status: "done" },
              { stage: "Lint", status: "done" },
              { stage: "Test", status: "done" },
              { stage: "Commit" },
            ],
          },
        ]),
      ),
    },
  ],
} satisfies Scenario;

const implementModelOf = (issueNum: number) => {
  const step = state(issues).issues[issueNum]!.steps.find(
    ({ stage }) => stage === "Implement",
  )!;
  return /--model '?([\w.-]+)/.exec(commandsByRun.get(step.runId!)!)?.[1];
};

export async function expectAnswers() {
  expect(implementModelOf(1)).toBe("claude-opus-5-5");
  expect(implementModelOf(2)).toBe("claude-fable-5-2");
}
