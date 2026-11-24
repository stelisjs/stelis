import type { Scenario } from "stelisjs/testing";
import { Format, Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, "unused import"]);

export default {
  description: "continues the scenario from the stage whose command is sent",
  given: started(issueNum),
  when: [Setup.create({ issueNum }), Format.create({ issueNum })],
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
            { stage: "Lint", status: "failed" },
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
