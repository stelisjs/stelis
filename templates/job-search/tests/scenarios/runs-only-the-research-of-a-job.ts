import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ad, startApplication } from "../given.ts";
import {
  askedFor,
  assistant,
  bySkill,
  eventually,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "research-job": (session) => session.finish("Wrote the research."),
  }),
);

export default {
  description: "runs only the research of a job after adding its worktree",
  given: [ad(1)],
  when: [startApplication(1, ["research-job"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("succeeded"));
  expect(workflowOfJob(1)).toMatchObject({
    stages: [
      { workflow: "job", stage: "AddJobWorktree" },
      { workflow: "research-job", stage: "Research" },
    ],
    done: ["research-job"],
  });
  expect(askedFor("research-job")).toHaveLength(1);
  expect(askedFor("tailor-cv")).toEqual([]);
  expect(askedFor("answer-form")).toEqual([]);
}
