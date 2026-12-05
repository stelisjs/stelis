import { app, state, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  notices,
  reaching,
  workflowOfJob,
} from "../sessions.ts";

const reason = "The session exited with code 1 without finishing the stage.";

export const steps = assistant(
  reaching("tailor-cv", () => ({ exitCode: 1, output: "" })),
);

export default {
  description:
    "ends the workflow as failed when the assistant's session exits without finishing its stage, stops the form answers, runs neither compile nor commit and tells the assistant",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  expect(workflowOfJob(1)?.steps).toMatchObject([
    { stage: "AddJobWorktree", status: "succeeded" },
    { stage: "Research", status: "succeeded" },
    { stage: "WriteCv", status: "failed", output: reason },
    { stage: "AnswerForm", status: "failed", stopped: true },
  ]);
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("failed");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
  await eventually(() => expect(notices()).toHaveLength(1));
  expect(notices()).toMatchObject([
    {
      channelId: state(jobSearchProjection).assistantChannel,
      mentions: [ASSISTANT],
      workflow: "job",
      key: "1",
      stage: "WriteCv",
      status: "failed",
      content: expect.stringContaining(reason),
    },
  ]);
}
