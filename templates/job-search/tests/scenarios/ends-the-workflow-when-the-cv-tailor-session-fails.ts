import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { systemMessages, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: () => {
    throw new Error("out of tokens");
  },
};

export default {
  description:
    "ends the workflow as failed when the cv tailor's session fails, and neither compile nor commit runs",
  given: [ad(1)],
  when: [StartWorkflow.create({ jobNum: 1, scenarios: ["tailor-cv"] })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  expect(workflowOfJob(1)?.steps).toMatchObject([
    {
      stage: "WriteCv",
      status: "failed",
      output: "The session exited with code 1.",
    },
  ]);
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("failed");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
  expect(systemMessages().map(({ content }) => content)).toContain(
    "Write cv failed",
  );
}
