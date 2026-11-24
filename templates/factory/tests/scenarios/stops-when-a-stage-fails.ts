import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, "unused import"]);

export default {
  description: "stops at a stage that fails, with the end of its output",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          steps: [
            { stage: "Setup", status: "done" },
            { stage: "Implement", status: "done", message: "Done." },
            { stage: "Simplify", status: "done" },
            { stage: "Format", status: "done" },
            {
              stage: "Lint",
              status: "failed",
              output: "unused import",
              runId: expect.any(String),
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
