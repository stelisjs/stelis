import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { exiting } from "../steps.ts";

const issueNum = 1;

export const steps = exiting(/^pnpm install /, 0);

export default {
  description: "runs the scenario's next stage once a stage ends",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          steps: [
            { stage: "Setup", status: "done" },
            {
              stage: "Implement",
              status: "running",
              runId: expect.any(String),
              sessionId: expect.any(String),
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
