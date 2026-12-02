import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect, vi } from "vitest";
import { StartScenario } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { botMessages } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) =>
    session.say("Should the CV lead with the editor work?"),
};

export default {
  description:
    "keeps the stage running when the cv tailor asks a question without saying it is done",
  given: [ad(1)],
  when: [StartScenario.create({ jobNum: 1, scenario: "tailor-cv" })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(botMessages(CV_TAILOR)).toHaveLength(1));
  const job = state(jobSearchProjection).jobs[1]!;
  expect(job.steps).toMatchObject([{ stage: "WriteCv", status: "running" }]);
  expect(statusOf(job)).toBe("running");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
}
