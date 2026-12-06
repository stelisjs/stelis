import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attentionOf } from "stelisjs/events";
import { state, type Scenario } from "stelisjs/testing";
import { beforeEach, expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  eventually,
  notices,
  stageSessions,
  workflowOfJob,
} from "../sessions.ts";

const worktree = () => join(jobSearch.worktreeRoot, "1-acme-senior-engineer");

beforeEach(() => {
  mkdirSync(worktree(), { recursive: true });
});

export default {
  description:
    "fails the application when the job's worktree cannot be added, starts no stage session and tells the assistant why",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  const run = workflowOfJob(1);
  expect(run?.steps).toMatchObject([
    {
      stage: "AddJobWorktree",
      status: "failed",
      output: `${worktree()} already exists.`,
    },
  ]);
  expect(attentionOf(run)).toEqual([
    { kind: "failed", stepId: run?.steps[0]?.stepId },
  ]);
  expect(stageSessions()).toEqual([]);
  await eventually(() => expect(notices()).toHaveLength(1));
  expect(notices()).toMatchObject([
    {
      channelId: state(jobSearchProjection).assistantChannel,
      mentions: [ASSISTANT],
      stage: "AddJobWorktree",
      status: "failed",
      content: expect.stringContaining(`${worktree()} already exists.`),
    },
  ]);
}
