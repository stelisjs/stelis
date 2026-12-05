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
import { passing } from "../steps.ts";

export const steps = assistant(
  reaching("tailor-cv", (session) => session.finish("Wrote the CV.")),
  passing([/typst compile/, "error: unknown variable: skils"]),
);

export default {
  description:
    "ends the workflow as failed when the CV does not compile, stops the form answers, commits nothing and tells the assistant why",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  expect(
    workflowOfJob(1)?.steps.map(({ stage, status }) => [stage, status]),
  ).toEqual([
    ["AddJobWorktree", "succeeded"],
    ["Research", "succeeded"],
    ["WriteCv", "succeeded"],
    ["AnswerForm", "failed"],
    ["Compile", "failed"],
  ]);
  expect(workflowOfJob(1)?.steps[3]?.stopped).toBe(true);
  expect(workflowOfJob(1)?.steps[4]?.output).toContain(
    "error: unknown variable: skils",
  );
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("failed");
  expect(
    app().log.some(
      (entry) =>
        ExecuteCliCommand.is(entry) && entry.payload.command.startsWith("git "),
    ),
  ).toBe(false);
  await eventually(() => expect(notices()).toHaveLength(1));
  expect(notices()).toMatchObject([
    {
      channelId: search.assistantChannel,
      mentions: [ASSISTANT],
      workflow: "job",
      key: "1",
      stage: "Compile",
      status: "failed",
      content: expect.stringContaining("error: unknown variable: skils"),
    },
  ]);
}
