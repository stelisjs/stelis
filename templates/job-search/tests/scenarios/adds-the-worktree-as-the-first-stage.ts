import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, sessionsOf, workflowOfJob } from "../sessions.ts";

const directory = "1-acme-senior-engineer";

export default {
  description:
    "adds the job's worktree on its own branch as the first stage of the application",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(1));
  const worktree = join(jobSearch.worktreeRoot, directory);
  expect(state(jobSearchProjection).jobs[1]!.workspace).toEqual({
    directory,
    branch: `jobs/${directory}`,
    worktree,
  });
  expect(existsSync(join(worktree, "cv.typ"))).toBe(true);
  expect(
    execFileSync("git", ["-C", worktree, "branch", "--show-current"], {
      encoding: "utf8",
    }).trim(),
  ).toBe(`jobs/${directory}`);
  expect(workflowOfJob(1)).toMatchObject({
    workflow: "job",
    input: { jobNum: 1 },
    stages: [
      { part: "worktree", stage: "AddJobWorktree" },
      { part: "research-job", stage: "Research" },
      { part: "tailor-cv", stage: "WriteCv" },
      { part: "tailor-cv", stage: "Compile" },
      { part: "tailor-cv", stage: "Commit" },
      { part: "answer-form", stage: "AnswerForm" },
    ],
    steps: [
      { stage: "AddJobWorktree", status: "succeeded" },
      { stage: "Research", status: "running" },
    ],
  });
}
