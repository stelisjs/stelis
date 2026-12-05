import { expect, test } from "vitest";
import { play, steps, type Scenario } from "stelisjs/testing";
import type { Script } from "./steps.ts";

const {
  default: scenario,
  steps: script,
  expectAnswers,
} = (await import(expect.getState().testPath!)) as {
  default: Scenario;
  steps?: Script;
  expectAnswers?: () => Promise<void>;
};
test(scenario.description, async () => {
  if (script !== undefined) {
    steps(script);
  }
  await play(scenario);
  await expectAnswers?.();
});
