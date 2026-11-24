import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Commit } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

export default {
  description: "waits for approval once the stage before the merge ends",
  given: started(issueNum),
  when: [Commit.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          status: "waiting-approval",
          steps: [{ stage: "Commit", status: "done", sha: expect.any(String) }],
        },
      },
    },
  ],
} satisfies Scenario;
