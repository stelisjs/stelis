import { expect, test } from "vitest";
import {
  bots,
  play,
  steps,
  type FakeBot,
  type Scenario,
} from "stelisjs/testing";
import { stelisBot } from "../bots/stelis.ts";
import type { Script } from "./steps.ts";

const {
  default: scenario,
  steps: script,
  bot,
  expectAnswers,
} = (await import(expect.getState().testPath!)) as {
  default: Scenario;
  steps?: Script;
  bot?: FakeBot;
  expectAnswers?: () => Promise<void>;
};
test(scenario.description, async () => {
  if (script !== undefined) {
    steps(script);
  }
  if (bot !== undefined) {
    bots({ [stelisBot.id]: bot });
  }
  await play(scenario);
  await expectAnswers?.();
});
