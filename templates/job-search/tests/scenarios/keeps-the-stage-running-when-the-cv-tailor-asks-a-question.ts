import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { botMessages, workflowOfJob } from "../sessions.ts";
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
  when: [StartWorkflow.create({ jobNum: 1, scenarios: ["tailor-cv"] })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(botMessages(CV_TAILOR)).toHaveLength(1));
  expect(workflowOfJob(1)?.steps).toMatchObject([
    { stage: "WriteCv", status: "running" },
  ]);
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("running");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
}
