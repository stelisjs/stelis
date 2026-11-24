import type { Scenario } from "stelisjs/testing";
import { Merge } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/merge\.ts/, "CONFLICT"]);

export default {
  description: "fails the merge with the end of what it printed",
  given: started(issueNum),
  when: [Merge.create({ issueNum })],
  failed: "CONFLICT",
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          merged: undefined,
          steps: [{ stage: "Merge", status: "failed", output: "CONFLICT" }],
        },
      },
    },
  ],
} satisfies Scenario;
