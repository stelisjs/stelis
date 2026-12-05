import { app, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { ad, startApplication } from "../given.ts";
import { assistant, eventually, reaching, workflowOfJob } from "../sessions.ts";

export const steps = assistant(
  reaching("tailor-cv", (session) => session.finish("Wrote the CV.")),
);

export default {
  description:
    "compiles the CV in the job's directory once the assistant finishes writing it",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(
      workflowOfJob(1)?.steps.map(({ stage, status }) => [stage, status]),
    ).toEqual([
      ["AddJobWorktree", "succeeded"],
      ["Research", "succeeded"],
      ["WriteCv", "succeeded"],
      ["AnswerForm", "running"],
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
