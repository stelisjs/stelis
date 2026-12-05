import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  eventually,
  sessionsOf,
  systemMessages,
  workflowOfJob,
} from "../sessions.ts";

export default {
  description:
    "starts the application of a job as a run titled with the job, whose stages work in the job's worktree",
  given: [ad(1)],
  when: [startApplication(1, ["research-job"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(1));
  const worktree = join(jobSearch.worktreeRoot, "1-acme-senior-engineer");
  const run = workflowOfJob(1)!;
  expect(run).toMatchObject({
    key: "1",
    title: "Job #1: Senior engineer at Acme",
    cwd: worktree,
    supervisor: ASSISTANT,
  });
  expect(sessionsOf(ASSISTANT)[0]).toMatchObject({
    workflowRunId: run.workflowRunId,
    cwd: worktree,
    prompt: expect.stringContaining(
      'You work on the stage "Research" of the workflow run "Job #1: Senior engineer at Acme".',
    ),
  });
  expect(systemMessages()).toEqual([]);
}
