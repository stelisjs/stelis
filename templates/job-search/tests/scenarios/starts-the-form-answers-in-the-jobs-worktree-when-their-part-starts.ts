import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  askedFor,
  assistant,
  eventually,
  reaching,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(reaching("answer-form"));

export default {
  description:
    "starts the assistant's stage session for the form answers in the job's worktree when that part starts",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(askedFor("answer-form")).toHaveLength(1));
  expect(askedFor("answer-form")[0]).toMatchObject({
    workflowRunId: workflowOfJob(1)?.workflowRunId,
    cwd: join(jobSearch.worktreeRoot, "1-acme-senior-engineer"),
    prompt: expect.stringContaining(
      "Answer the application form with the `job-search:answer-form` skill.",
    ),
  });
  expect(workflowOfJob(1)?.steps).toMatchObject([
    { stage: "AddJobWorktree", status: "succeeded" },
    { stage: "Research", status: "succeeded" },
    { stage: "WriteCv", status: "succeeded" },
    { stage: "Compile", status: "succeeded" },
    { stage: "Commit", status: "succeeded" },
    { stage: "AnswerForm", status: "running", bot: ASSISTANT },
  ]);
}
