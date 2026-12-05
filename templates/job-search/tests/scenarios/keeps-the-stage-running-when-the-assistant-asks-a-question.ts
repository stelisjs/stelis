import { app, state, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  notices,
  reaching,
  workflowOfJob,
} from "../sessions.ts";

const question = "Should the CV lead with the editor work?";

export const steps = assistant(
  reaching("tailor-cv", (session) => session.ask(question)),
);

export default {
  description:
    "keeps the stage running and waiting when the assistant's session ends its turn with a question, and tells the assistant in its direct message",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(notices()).toHaveLength(1));
  expect(workflowOfJob(1)?.steps).toMatchObject([
    { stage: "AddJobWorktree", status: "succeeded" },
    { stage: "Research", status: "succeeded" },
    { stage: "WriteCv", status: "running", waiting: true, question },
    { stage: "AnswerForm", status: "running" },
  ]);
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("running");
  expect(notices()).toMatchObject([
    {
      channelId: search.assistantChannel,
      mentions: [ASSISTANT],
      workflow: "job",
      key: "1",
      stage: "WriteCv",
      status: "asked",
      content: expect.stringContaining(question),
    },
  ]);
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
}
