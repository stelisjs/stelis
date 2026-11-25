import { expect } from "vitest";
import { dispatch, type Scenario } from "stelisjs/testing";
import { ReadStepOutput, Setup } from "../../commands/commands.ts";
import { started } from "../given.ts";
import { lintOutput, lintStepOf, passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, lintOutput]);

export default {
  description:
    "reads the output of a step, cut to its last 20,000 characters and marked as cut",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
} satisfies Scenario;

export async function expectAnswers() {
  const step = await lintStepOf(issueNum);
  expect(await dispatch(ReadStepOutput, { issueNum, step })).toEqual({
    output: lintOutput.slice(-20_000),
    cut: `The output is cut to its last 20000 of ${lintOutput.length} characters.`,
  });
}
