import { expect, test } from "vitest";
import {
  bots,
  play,
  steps,
  type FakeBot,
  type Scenario,
} from "stelisjs/testing";
import type { Script } from "./steps.ts";

const {
  default: scenario,
  steps: script,
  bots: fakes,
  expectAnswers,
} = (await import(expect.getState().testPath!)) as {
  default: Scenario;
  steps?: Script;
  bots?: Record<string, FakeBot>;
  expectAnswers?: () => Promise<void>;
};
test(scenario.description, async () => {
  if (script !== undefined) {
    steps(script);
  }
  if (fakes !== undefined) {
    bots(fakes);
  }
  await play(scenario);
  await expectAnswers?.();
});
