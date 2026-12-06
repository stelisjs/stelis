import { join } from "node:path";
import { RunAgentSession } from "stelisjs/events";
import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, stageSessions, workflowOfJob } from "../sessions.ts";

export default {
  description:
    "starts the first part of the application after its worktree, with the parts planned in the config's order",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(stageSessions()).toHaveLength(1));
  const search = state(jobSearchProjection);
  expect(workflowOfJob(1)).toMatchObject({
    workflow: "job",
    stages: [
      { part: "worktree", stage: "AddJobWorktree" },
      { part: "research-job", stage: "Research" },
      { part: "tailor-cv", stage: "WriteCv" },
      { part: "tailor-cv", stage: "Compile" },
      { part: "tailor-cv", stage: "Commit" },
      { part: "answer-form", stage: "AnswerForm" },
    ],
    done: ["worktree"],
    steps: [
      { stage: "AddJobWorktree", status: "succeeded" },
      {
        stage: "Research",
        status: "running",
        command: RunAgentSession.name,
      },
    ],
  });
  expect(statusOf(search, { jobNum: 1 })).toBe("running");
  expect(stageSessions()[0]).toMatchObject({
    workflowRunId: workflowOfJob(1)?.workflowRunId,
    cwd: join(jobSearch.worktreeRoot, "1-acme-senior-engineer"),
    prompt: expect.stringContaining(
      "Research this job with the `job-search:research-job` skill.",
    ),
  });
}
