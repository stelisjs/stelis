import { app, state, type Scenario } from "stelisjs/testing";
import { Plan, UpsertPlan } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { inSessions } from "../steps.ts";

const issueNum = 1;
const plan = "1. Add a logger.";

export const steps = inSessions(async ({ runId }) => {
  const { stage } = state(issues).issues[issueNum]!.steps.at(-1)!;
  if (stage === "Plan") {
    await app().append(UpsertPlan.create({ issueNum, plan }), { runId });
  }
});

export default {
  description: "goes from the saved plan straight to implement",
  given: started(issueNum, "plan-implement-review"),
  when: [Plan.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          plan,
          steps: [
            { stage: "Plan", status: "done", message: plan },
            { stage: "Implement", status: "running" },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
