import { join } from "node:path";
import { state, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { JOB_RESEARCHER } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { sessionsOf, systemMessages } from "../sessions.ts";

export default {
  description:
    "starts the first scenario of a workflow, which keeps the scenarios in the config's order",
  given: [ad(1)],
  when: [
    StartWorkflow.create({
      jobNum: 1,
      scenarios: ["tailor-cv", "research-job"],
    }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(sessionsOf(JOB_RESEARCHER)).toHaveLength(1));
  const job = state(jobSearchProjection).jobs[1]!;
  expect(job).toMatchObject({
    workflow: ["research-job", "tailor-cv"],
    scenario: "research-job",
    done: [],
    steps: [{ stage: "Research", status: "running", bot: JOB_RESEARCHER }],
  });
  expect(statusOf(job)).toBe("running");
  expect(sessionsOf(JOB_RESEARCHER)[0]).toMatchObject({
    threadId: job.thread.threadId,
    cwd: join(jobSearch.worktreeRoot, "1-acme-senior-engineer"),
  });
  expect(
    systemMessages().find(({ mentions }) => mentions.includes(JOB_RESEARCHER)),
  ).toMatchObject({
    content: "@job-researcher research this job",
    data: { jobNum: 1, stage: "Research", status: "started" },
  });
}
