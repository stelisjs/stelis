import { join } from "node:path";
import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, sessionsOf, workflowOfJob } from "../sessions.ts";

export default {
  description:
    "starts the first part of the application after its worktree, which keeps the parts in the config's order",
  given: [ad(1)],
  when: [startApplication(1, ["tailor-cv", "research-job"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(1));
  const search = state(jobSearchProjection);
  expect(workflowOfJob(1)).toMatchObject({
    workflow: "job",
    stages: [
      { workflow: "job", stage: "AddJobWorktree" },
      { workflow: "research-job", stage: "Research" },
      { workflow: "tailor-cv", stage: "WriteCv" },
      { workflow: "tailor-cv", stage: "Compile" },
      { workflow: "tailor-cv", stage: "Commit" },
    ],
    done: [],
    steps: [
      { stage: "AddJobWorktree", status: "succeeded" },
      { stage: "Research", status: "running", bot: ASSISTANT },
    ],
  });
  expect(statusOf(search, { jobNum: 1 })).toBe("running");
  expect(sessionsOf(ASSISTANT)[0]).toMatchObject({
    workflowRunId: workflowOfJob(1)?.workflowRunId,
    cwd: join(jobSearch.worktreeRoot, "1-acme-senior-engineer"),
    prompt: expect.stringContaining(
      "Research this job with the `job-search:research-job` skill.",
    ),
  });
}
