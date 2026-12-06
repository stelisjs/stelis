import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  stageSessions,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant((session) => session.finish("Done."));

export default {
  description:
    "starts a stage session with the skill of each stage in the job's worktree, which reads the job with GetJobAd",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("succeeded"));
  const { workflowRunId } = workflowOfJob(1)!;
  const sessions = stageSessions();
  expect(
    sessions.map(({ prompt }) =>
      prompt
        .split("\n\n")
        .filter((part) => !part.startsWith("Call `"))
        .slice(-3),
    ),
  ).toEqual([
    [
      'You work on the stage "Research" of the workflow run "Job #1: Senior engineer at Acme".',
      'The input of the run: {"jobNum":1}',
      "Research this job with the `job-search:research-job` skill. Read the job with `GetJobAd`. You work in the job's worktree.",
    ],
    [
      'You work on the stage "Write cv" of the workflow run "Job #1: Senior engineer at Acme".',
      'The input of the run: {"jobNum":1}',
      "Write a CV with the `job-search:tailor-cv` skill. Read the job with `GetJobAd`. You work in the job's worktree.",
    ],
    [
      'You work on the stage "Answer form" of the workflow run "Job #1: Senior engineer at Acme".',
      'The input of the run: {"jobNum":1}',
      "Answer the application form with the `job-search:answer-form` skill. Read the job with `GetJobAd`. You work in the job's worktree.",
    ],
  ]);
  const cwd = join(jobSearch.worktreeRoot, "1-acme-senior-engineer");
  expect(
    sessions.map((session) => [session.workflowRunId, session.cwd]),
  ).toEqual([
    [workflowRunId, cwd],
    [workflowRunId, cwd],
    [workflowRunId, cwd],
  ]);
}
