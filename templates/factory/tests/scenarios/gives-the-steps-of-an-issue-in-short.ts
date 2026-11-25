import { expect } from "vitest";
import { dispatch, type Scenario } from "stelisjs/testing";
import { GetIssue, Setup } from "../../commands/commands.ts";
import { started } from "../given.ts";
import { lintOutput, passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, lintOutput]);

export default {
  description:
    "gives the steps of an issue without their output, however long it is",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
} satisfies Scenario;

export async function expectAnswers() {
  const issue = await dispatch(GetIssue, { issueNum });
  expect(JSON.stringify(issue).length).toBeLessThan(5_000);
  expect(issue.steps).toMatchObject([
    { id: expect.any(String), stage: "Setup", status: "done" },
    {
      id: expect.any(String),
      stage: "Implement",
      status: "done",
      session: expect.any(String),
      message: "Done.",
    },
    { stage: "Simplify", status: "done", session: expect.any(String) },
    { stage: "Format", status: "done" },
    { id: expect.any(String), stage: "Lint", status: "failed" },
  ]);
  expect(issue.steps[4]).not.toHaveProperty("output");
}
