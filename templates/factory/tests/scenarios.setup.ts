import { expect, test } from "vitest";
import { play, steps, type Scenario } from "stelisjs/testing";
import type { Script } from "./steps.ts";

const { default: scenario, steps: script } = (await import(
  expect.getState().testPath!
)) as { default: Scenario; steps?: Script };
test(scenario.description, () => {
  if (script !== undefined) {
    steps(script);
  }
  return play(scenario);
});
