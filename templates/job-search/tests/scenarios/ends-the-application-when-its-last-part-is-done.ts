import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { assistant, eventually, workflowOfJob } from "../sessions.ts";

export const steps = assistant((session) => session.finish());

export default {
  description: "ends the application as succeeded once every part is done",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("succeeded"));
  expect(workflowOfJob(1)?.done.toSorted()).toEqual([
    "answer-form",
    "research-job",
    "tailor-cv",
    "worktree",
  ]);
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("idle");
}
