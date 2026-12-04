import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ThreadDirectorySet } from "stelisjs/events";
import { app, state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { JOB_RESEARCHER } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, sessionsOf, workflowOfJob } from "../sessions.ts";

const directory = "1-acme-senior-engineer";

export default {
  description:
    "starting the application adds the job's worktree on its own branch, then opens its thread there and starts the job's workflow in it",
  given: [ad(1)],
  when: [startApplication(1, ["research-job"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(JOB_RESEARCHER)).toHaveLength(1));
  const worktree = join(jobSearch.worktreeRoot, directory);
  const job = state(jobSearchProjection).jobs[1]!;
  expect(job.workspace).toEqual({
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
  expect(
    app()
      .log.filter((entry) => ThreadDirectorySet.is(entry))
      .map(({ payload }) => payload),
  ).toEqual([{ ...job.thread, cwd: worktree }]);
  expect(workflowOfJob(1)).toMatchObject({
    workflow: "job",
    input: { jobNum: 1 },
    steps: [{ stage: "Research", status: "running" }],
  });
}
