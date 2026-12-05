import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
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
    "answer-form": (session) => session.finish("Answered the form."),
  }),
);

export default {
  description:
    "skips the scenarios a workflow leaves out and ends after its last one",
  given: [ad(1)],
  when: [startApplication(1, ["research-job", "answer-form"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(workflowOfJob(1)?.done).toEqual(["research-job", "answer-form"]),
  );
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("idle");
  expect(askedFor("tailor-cv")).toEqual([]);
}
