import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { beforeEach, expect } from "vitest";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { emptyRepository, testProject } from "../project.ts";
import { eventually, workflowOfJob } from "../sessions.ts";
import type { Script } from "../steps.ts";

beforeEach(() => {
  Object.assign(jobSearch, testProject(emptyRepository()));
});

export const steps: Script = (step) =>
  step.command.startsWith("git ")
    ? {
        exitCode: 0,
        output: execSync(step.command, { cwd: step.cwd, encoding: "utf8" }),
      }
    : { exitCode: 0, output: "" };

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => {
    const { worktree, directory } =
      state(jobSearchProjection).jobs[1]!.workspace;
    const cv = join(worktree, "jobs", directory, "cv");
    mkdirSync(cv, { recursive: true });
    writeFileSync(join(cv, "cv.typ"), "= Ana Horvat\n");
    session.say("Wrote the CV.", { done: true });
  },
};

export default {
  description:
    "opens a job and commits its CV in a target repository that has no commits yet",
  given: [ad(1)],
  when: [startApplication(1, ["tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.done).toEqual(["tailor-cv"]));
  const { worktree, branch } = state(jobSearchProjection).jobs[1]!.workspace;
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", worktree, ...args], { encoding: "utf8" }).trim();
  expect(git("branch", "--show-current")).toBe(branch);
  expect(git("ls-tree", "-r", "--name-only", "HEAD")).toBe(
    "jobs/1-acme-senior-engineer/cv/cv.typ",
  );
}
