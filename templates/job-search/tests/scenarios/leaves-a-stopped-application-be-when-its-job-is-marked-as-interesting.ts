import type { Scenario } from "stelisjs/testing";
import { WorkflowEnded } from "stelisjs/events";
import { expect } from "vitest";
import { SetJobAdInterest } from "../../commands/commands.ts";
import { JOB_WORKFLOW } from "../../events/schema.ts";
import { ad, researching, worktreeAdded } from "../given.ts";
import { stageSessions, workflowOfJob } from "../sessions.ts";

export default {
  description:
    "leaves a stopped application be when its job is marked as interesting",
  given: [
    ad(1),
    worktreeAdded(1),
    ...researching(1),
    WorkflowEnded.create({
      workflowRunId: "job-1",
      workflow: JOB_WORKFLOW,
      key: "1",
      status: "failed",
      stopped: true,
    }),
  ],
  when: [SetJobAdInterest.create({ jobNum: 1, interested: true })],
} satisfies Scenario;

export async function expectAnswers() {
  expect(workflowOfJob(1)).toMatchObject({
    workflowRunId: "job-1",
    stopped: true,
  });
  expect(stageSessions()).toEqual([]);
}
