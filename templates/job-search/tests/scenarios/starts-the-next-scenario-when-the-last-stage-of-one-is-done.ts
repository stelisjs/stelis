import { RunAgentSession } from "stelisjs/events";
import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  bySkill,
  eventually,
  stageSessions,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "research-job": (session) => session.finish("Wrote the research."),
  }),
);

export default {
  description:
    "starts the parts that require a part of the application together once its last stage is done",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(stageSessions()).toHaveLength(3));
  expect(workflowOfJob(1)).toMatchObject({
    done: ["worktree", "research-job"],
    steps: [
      { part: "worktree", stage: "AddJobWorktree", status: "succeeded" },
      { part: "research-job", stage: "Research", status: "succeeded" },
      {
        part: "tailor-cv",
        stage: "WriteCv",
        status: "running",
        command: RunAgentSession.name,
      },
      {
        part: "answer-form",
        stage: "AnswerForm",
        status: "running",
        command: RunAgentSession.name,
      },
    ],
  });
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("running");
}
