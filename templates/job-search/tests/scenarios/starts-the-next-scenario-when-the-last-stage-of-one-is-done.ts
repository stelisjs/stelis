import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { CV_TAILOR, JOB_RESEARCHER } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { sessionsOf, workflowOfJob } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [JOB_RESEARCHER]: (session) =>
    session.say("Wrote the research.", { done: true }),
};

export default {
  description:
    "starts the next scenario of the workflow when the last stage of one is done",
  given: [ad(1)],
  when: [
    StartWorkflow.create({
      jobNum: 1,
      scenarios: ["research-job", "tailor-cv"],
    }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(sessionsOf(CV_TAILOR)).toHaveLength(1));
  expect(workflowOfJob(1)).toMatchObject({
    done: ["research-job"],
    steps: [
      { workflow: "research-job", stage: "Research", status: "succeeded" },
      {
        workflow: "tailor-cv",
        stage: "WriteCv",
        status: "running",
        bot: CV_TAILOR,
      },
    ],
  });
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("running");
}
