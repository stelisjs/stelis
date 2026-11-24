import type { Scenario } from "stelisjs/testing";
import { Lint, Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { exiting } from "../steps.ts";

const issueNum = 1;

export const steps = exiting(/^pnpm install /, 0);

export default {
  description: "runs one stage of an issue at a time",
  given: started(issueNum),
  when: [Setup.create({ issueNum }), Lint.create({ issueNum })],
  rejected: "Issue #1 is still at Implement.",
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          steps: [
            { stage: "Setup", status: "done" },
            { stage: "Implement", status: "running" },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
