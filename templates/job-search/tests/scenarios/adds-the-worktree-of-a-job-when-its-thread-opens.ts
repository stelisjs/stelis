import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ThreadDirectorySet } from "stelisjs/events";
import { app, state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { OpenJobThread } from "../../commands/commands.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";

const directory = "1-acme-senior-engineer";

export default {
  description:
    "adds the worktree of a job on its own branch when its thread opens, and runs the thread's bots in it",
  given: [ad(1)],
  when: [OpenJobThread.create({ jobNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  const worktree = join(jobSearch.worktreeRoot, directory);
  const job = state(jobSearchProjection).jobs[1]!;
  expect(job).toMatchObject({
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
}
