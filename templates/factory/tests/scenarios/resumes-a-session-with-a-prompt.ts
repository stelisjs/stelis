import type { Scenario } from "stelisjs/testing";
import { Implement, Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;
const session = "session-1";
const prompt = 'Lint failed on an unused import. Say "Removed."';

export const steps = passing([/^pnpm lint$/, "unused import"]);

export default {
  description:
    "runs a stage in the session and with the prompt its command names, and continues the scenario from it",
  given: started(issueNum),
  when: [
    Setup.create({ issueNum }),
    Implement.create({ issueNum, session, prompt }),
  ],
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
            {
              stage: "Implement",
              status: "done",
              prompt,
              sessionId: session,
              message: "Removed. In session-1.",
            },
            { stage: "Simplify", status: "done", message: "Done." },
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
