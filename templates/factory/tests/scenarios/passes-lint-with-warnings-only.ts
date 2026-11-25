import type { Scenario } from "stelisjs/testing";
import { Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { linting } from "../steps.ts";

const issueNum = 1;

export const steps = linting({
  errors: [],
  warnings: [
    "  ! react(only-export-components): Fast refresh only works when a file only exports components.",
  ],
});

export default {
  description: "passes a lint run with warnings and no errors",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          steps: [
            { stage: "Setup", status: "done" },
            { stage: "Implement", status: "done" },
            { stage: "Simplify", status: "done" },
            { stage: "Format", status: "done" },
            { stage: "Lint", status: "done" },
            { stage: "Test", status: "done" },
            { stage: "Commit" },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
