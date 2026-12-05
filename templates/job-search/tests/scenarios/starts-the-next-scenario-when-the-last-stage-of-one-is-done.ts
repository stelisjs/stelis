import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  bySkill,
  eventually,
  sessionsOf,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "research-job": (session) => session.finish("Wrote the research."),
  }),
);

export default {
  description:
    "starts the next part of the application when the last stage of one is done",
  given: [ad(1)],
  when: [startApplication(1, ["research-job", "tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(2));
  expect(workflowOfJob(1)).toMatchObject({
    done: ["research-job"],
    steps: [
      { workflow: "job", stage: "AddJobWorktree", status: "succeeded" },
      { workflow: "research-job", stage: "Research", status: "succeeded" },
      {
        workflow: "tailor-cv",
        stage: "WriteCv",
        status: "running",
        bot: ASSISTANT,
      },
    ],
  });
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("running");
}
