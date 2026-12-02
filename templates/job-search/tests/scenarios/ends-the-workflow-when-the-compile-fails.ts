import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { systemMessages, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing([
  /typst compile/,
  "error: unknown variable: skils",
]);

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => session.say("Wrote the CV.", { done: true }),
};

export default {
  description:
    "ends the workflow as failed when the CV does not compile, and commits nothing",
  given: [ad(1)],
  when: [
    StartWorkflow.create({
      jobNum: 1,
      scenarios: ["tailor-cv", "answer-form"],
    }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  expect(
    workflowOfJob(1)?.steps.map(({ stage, status }) => [stage, status]),
  ).toEqual([
    ["WriteCv", "succeeded"],
    ["Compile", "failed"],
  ]);
  expect(workflowOfJob(1)?.steps[1]?.output).toContain(
    "error: unknown variable: skils",
  );
  const search = state(jobSearchProjection);
  expect(statusOf(search, search.jobs[1])).toBe("failed");
  expect(
    app().log.some(
      (entry) =>
        ExecuteCliCommand.is(entry) && entry.payload.command.startsWith("git "),
    ),
  ).toBe(false);
  expect(systemMessages().map(({ content }) => content)).toContain(
    "Compile failed",
  );
}
