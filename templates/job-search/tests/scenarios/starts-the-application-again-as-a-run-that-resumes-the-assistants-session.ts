import { join } from "node:path";
import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { StartApplication } from "../../commands/commands.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  bySkill,
  eventually,
  sessionsOf,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "research-job": (session) => session.finish("Wrote the research."),
  }),
);

export default {
  description:
    "starts the application of a job again as a new run for the job, which resumes the assistant's session of the first run",
  given: [ad(1)],
  when: [startApplication(1, ["research-job"])],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("succeeded"));
  const first = workflowOfJob(1)!;

  await dispatch(StartApplication, { jobNum: 1, only: ["research-job"] });

  await eventually(() =>
    expect(workflowOfJob(1)).toMatchObject({
      workflowRunId: expect.not.stringMatching(first.workflowRunId),
      key: first.key,
      status: "succeeded",
    }),
  );
  const cwd = join(jobSearch.worktreeRoot, "1-acme-senior-engineer");
  const [started, resumed] = sessionsOf(ASSISTANT);
  expect(sessionsOf(ASSISTANT)).toHaveLength(2);
  expect(started).toMatchObject({
    workflowRunId: first.workflowRunId,
    sessionId: started?.runId,
    cwd,
    prompt: expect.stringContaining("You help one person with a job search"),
  });
  expect(resumed).toMatchObject({
    workflowRunId: workflowOfJob(1)?.workflowRunId,
    sessionId: started?.sessionId,
    cwd,
    prompt: expect.not.stringContaining("You help one person"),
  });
  expect(resumed?.runId).not.toBe(started?.runId);
  expect(workflowOfJob(1)?.sessions).toEqual({
    [ASSISTANT]: { id: started?.sessionId, runId: resumed?.runId },
  });
}
