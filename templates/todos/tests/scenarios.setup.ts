import { expect, test } from "vitest";
import { play, type Scenario } from "stelisjs/testing";

const { default: scenario } = (await import(expect.getState().testPath!)) as {
  default: Scenario;
};
test(scenario.description, () => play(scenario));
