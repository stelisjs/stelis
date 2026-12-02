import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { CV_TAILOR, JOB_RESEARCHER } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { sessionsOf } from "../sessions.ts";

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
  const job = state(jobSearchProjection).jobs[1]!;
  expect(job).toMatchObject({
    scenario: "tailor-cv",
    done: ["research-job"],
    steps: [{ stage: "WriteCv", status: "running", bot: CV_TAILOR }],
  });
  expect(statusOf(job)).toBe("running");
}
