import { join } from "node:path";
import { state, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { StartWorkflow } from "../../commands/commands.ts";
import { APPLICATION_WRITER } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";
import { sessionsOf, systemMessages, workflowOfJob } from "../sessions.ts";

export default {
  description:
    "asks the application writer in the job's worktree when the form scenario starts",
  given: [ad(1)],
  when: [StartWorkflow.create({ jobNum: 1, scenarios: ["answer-form"] })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() =>
    expect(sessionsOf(APPLICATION_WRITER)).toHaveLength(1),
  );
  const job = state(jobSearchProjection).jobs[1]!;
  expect(sessionsOf(APPLICATION_WRITER)[0]).toMatchObject({
    threadId: job.thread.threadId,
    cwd: join(jobSearch.worktreeRoot, "1-acme-senior-engineer"),
  });
  expect(
    systemMessages().find(({ mentions }) =>
      mentions.includes(APPLICATION_WRITER),
    ),
  ).toMatchObject({
    content: "@application-writer answer the application form",
    data: { workflow: "answer-form", stage: "AnswerForm", status: "started" },
  });
  expect(workflowOfJob(1)?.steps).toMatchObject([
    { stage: "AnswerForm", status: "running", bot: APPLICATION_WRITER },
  ]);
}
