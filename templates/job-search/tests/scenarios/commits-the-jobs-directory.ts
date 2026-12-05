import { app, state, type Scenario } from "stelisjs/testing";
import { ExecuteCliCommand } from "stelisjs/events";
import { expect } from "vitest";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import { assistant, eventually, reaching, workflowOfJob } from "../sessions.ts";

export const steps = assistant(
  reaching("tailor-cv", (session) => session.finish("Wrote the CV.")),
);

export default {
  description:
    "commits the job's directory apart from the form answers in its worktree once the CV compiles, which ends the part",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.done).toContain("tailor-cv"));
  const job = state(jobSearchProjection).jobs[1]!;
  const commit = app()
    .log.filter((entry) => ExecuteCliCommand.is(entry))
    .map((entry) => (ExecuteCliCommand.is(entry) ? entry.payload : undefined))
    .at(-1);
  expect(commit).toMatchObject({
    cwd: job.workspace?.worktree,
    command:
      "git add jobs/1-acme-senior-engineer ':(exclude)jobs/1-acme-senior-engineer/application' && git commit -m 'job: Senior engineer at Acme'",
  });
}
