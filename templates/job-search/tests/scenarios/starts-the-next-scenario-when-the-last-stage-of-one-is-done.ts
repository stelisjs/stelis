import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { CV_TAILOR, JOB_RESEARCHER } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, sessionsOf, workflowOfJob } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [JOB_RESEARCHER]: (session) =>
    session.say("Wrote the research.", { done: true }),
};

export default {
  description:
    "starts the next scenario of the workflow when the last stage of one is done",
  given: [ad(1)],
  when: [startApplication(1, ["research-job", "tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(CV_TAILOR)).toHaveLength(1));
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
