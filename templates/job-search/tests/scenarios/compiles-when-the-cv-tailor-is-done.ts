import { app, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { CV_TAILOR } from "../../events/schema.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => session.say("Wrote the CV.", { done: true }),
};

export default {
  description:
    "compiles the CV in the job's directory once the cv tailor says it is done",
  given: [ad(1)],
  when: [startApplication(1, ["tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(
      workflowOfJob(1)?.steps.map(({ stage, status }) => [stage, status]),
    ).toEqual([
      ["WriteCv", "succeeded"],
      ["Compile", "succeeded"],
      ["Commit", "succeeded"],
    ]),
  );
  expect(
    app()
      .log.filter((entry) => ExecuteCliCommand.is(entry))
      .map((entry) =>
        ExecuteCliCommand.is(entry) ? entry.payload.command : undefined,
      ),
  ).toContain(
    "typst compile --root . jobs/1-acme-senior-engineer/cv/cv.typ jobs/1-acme-senior-engineer/cv/cv.pdf",
  );
}
