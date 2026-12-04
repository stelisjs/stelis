import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { CV_TAILOR } from "../../events/schema.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { eventually, workflowOfJob } from "../sessions.ts";
import { passing } from "../steps.ts";

export const steps = passing();

export const bots: Record<string, FakeBot> = {
  [CV_TAILOR]: (session) => session.say("Wrote the CV.", { done: true }),
};

export default {
  description:
    "commits the job's directory in its worktree once the CV compiles, which ends the scenario",
  given: [ad(1)],
  when: [startApplication(1, ["tailor-cv"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.done).toEqual(["tailor-cv"]));
  const search = state(jobSearchProjection);
  const job = search.jobs[1]!;
  expect(statusOf(search, job)).toBe("idle");
  const commit = app()
    .log.filter((entry) => ExecuteCliCommand.is(entry))
    .map((entry) => (ExecuteCliCommand.is(entry) ? entry.payload : undefined))
    .at(-1);
  expect(commit).toMatchObject({
    cwd: job.workspace?.worktree,
    command:
      "git add jobs/1-acme-senior-engineer && git commit -m 'job: Senior engineer at Acme'",
  });
}
