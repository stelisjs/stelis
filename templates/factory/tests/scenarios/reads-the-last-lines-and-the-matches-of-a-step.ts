import { expect } from "vitest";
import { dispatch, type Scenario } from "stelisjs/testing";
import { ReadStepOutput, Setup } from "../../commands/commands.ts";
import { started } from "../given.ts";
import { lintOutput, lintStepOf, passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, lintOutput]);

export default {
  description:
    "reads the last lines of a step's output, and the lines that match a text with the lines around them",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
} satisfies Scenario;

export async function expectAnswers() {
  const step = await lintStepOf(issueNum);
  expect(await dispatch(ReadStepOutput, { issueNum, step, tail: 2 })).toEqual({
    output: "ok 009998\nok 009999",
  });
  expect(
    await dispatch(ReadStepOutput, { issueNum, step, match: "unused" }),
  ).toEqual({
    output: [
      "ok 004998",
      "ok 004999",
      "error  unused import",
      "ok 005001",
      "ok 005002",
      "--",
      "ok 006998",
      "ok 006999",
      "error  unused import",
      "ok 007001",
      "ok 007002",
    ].join("\n"),
  });
}
