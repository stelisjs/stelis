import { app, dispatch, state, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand, StopWorkflow } from "stelisjs/events";
import { expect } from "vitest";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, systemMessages, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export default {
  description:
    "stopping while the cv tailor writes ends the workflow as stopped, and neither compile nor commit runs",
  given: [ad(1)],
  when: [startApplication(1, ["tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(workflowOfJob(1)?.steps.at(-1)).toMatchObject({
      stage: "WriteCv",
      status: "running",
    }),
  );
  await dispatch(StopWorkflow, {
    workflowRunId: workflowOfJob(1)!.workflowRunId,
  });
  expect(workflowOfJob(1)).toMatchObject({
    status: "failed",
    stopped: true,
    steps: [{ stage: "WriteCv", status: "failed", stopped: true }],
  });
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("idle");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
  expect(systemMessages().map(({ content }) => content)).toContain(
    "Write cv stopped",
  );
}
