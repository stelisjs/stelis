import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartScenario } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { systemMessages } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing([
  /typst compile/,
  "error: unknown variable: skils",
]);

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => session.say("Fixed it.", { done: true }),
};

export default {
  description:
    "returns the first three failed compiles to the cv tailor with the end of their output, and not the fourth",
  given: [ad(1)],
  when: [StartScenario.create({ jobNum: 1, scenario: "tailor-cv" })],
} satisfies Scenario;

const stages = () =>
  state(jobSearchProjection).jobs[1]!.steps.map(({ stage, status }) => [
    stage,
    status,
  ]);

export async function expectAnswers() {
  await vi.waitFor(() =>
    expect(stages()).toEqual([
      ["WriteCv", "done"],
      ["Compile", "failed"],
      ["WriteCv", "done"],
      ["Compile", "failed"],
      ["WriteCv", "done"],
      ["Compile", "failed"],
      ["WriteCv", "done"],
      ["Compile", "failed"],
    ]),
  );
  expect(statusOf(state(jobSearchProjection).jobs[1]!)).toBe("failed");
  const returned = systemMessages().filter(({ mentions }) =>
    mentions.includes(CV_TAILOR),
  );
  expect(returned.map(({ content }) => content.split("\n")[0])).toEqual([
    "@cv-tailor write a cv",
    "@cv-tailor Compile failed:",
    "@cv-tailor Compile failed:",
    "@cv-tailor Compile failed:",
  ]);
  expect(returned[1]!.content).toContain("error: unknown variable: skils");
  expect(returned[1]!.data).toEqual({
    jobNum: 1,
    stage: "WriteCv",
    status: "started",
  });
}
