import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect, vi } from "vitest";
import { StartScenario } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => session.say("Wrote the CV.", { done: true }),
};

export default {
  description:
    "compiles the CV in the job's directory once the cv tailor says it is done",
  given: [ad(1)],
  when: [StartScenario.create({ jobNum: 1, scenario: "tailor-cv" })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() =>
    expect(
      state(jobSearchProjection).jobs[1]!.steps.map(({ stage, status }) => [
        stage,
        status,
      ]),
    ).toEqual([
      ["WriteCv", "done"],
      ["Compile", "done"],
      ["Commit", "done"],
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
