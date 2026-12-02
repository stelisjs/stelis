import { app, state, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { StartWorkflow, StopWorkflow } from "../../commands/commands.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { systemMessages, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export default {
  description:
    "stopping while the cv tailor writes ends the workflow as stopped, and neither compile nor commit runs",
  given: [ad(1)],
  when: [
    StartWorkflow.create({ jobNum: 1, scenarios: ["tailor-cv"] }),
    StopWorkflow.create({ jobNum: 1 }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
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
