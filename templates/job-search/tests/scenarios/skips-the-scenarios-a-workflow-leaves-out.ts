import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import {
  APPLICATION_WRITER,
  CV_TAILOR,
  JOB_RESEARCHER,
} from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { sessionsOf, workflowOfJob } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [JOB_RESEARCHER]: (session) =>
    session.say("Wrote the research.", { done: true }),
  [APPLICATION_WRITER]: (session) =>
    session.say("Answered the form.", { done: true }),
};

export default {
  description:
    "skips the scenarios a workflow leaves out and ends after its last one",
  given: [ad(1)],
  when: [
    StartWorkflow.create({
      jobNum: 1,
      scenarios: ["research-job", "answer-form"],
    }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() =>
    expect(workflowOfJob(1)?.done).toEqual(["research-job", "answer-form"]),
  );
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("idle");
  expect(sessionsOf(CV_TAILOR)).toEqual([]);
}
