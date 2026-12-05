import { join } from "node:path";
import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { StartApplication } from "../../commands/commands.ts";
import { APPLICATION_WRITER, ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  sessionsOf,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant((session) => session.finish());

export default {
  description:
    "starts the application of a job again as a new run for the job, which resumes each bot's session of the first run",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("succeeded"));
  const first = workflowOfJob(1)!;

  await dispatch(StartApplication, { jobNum: 1 });

  await eventually(() =>
    expect(workflowOfJob(1)).toMatchObject({
      workflowRunId: expect.not.stringMatching(first.workflowRunId),
      key: first.key,
      status: "succeeded",
    }),
  );
  const cwd = join(jobSearch.worktreeRoot, "1-acme-senior-engineer");
  const sessions = sessionsOf(ASSISTANT);
  const [started, , resumed] = sessions;
  expect(sessions).toHaveLength(4);
  const answers = sessionsOf(APPLICATION_WRITER);
  expect(answers).toHaveLength(2);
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
    [ASSISTANT]: { id: started?.sessionId, runId: sessions.at(-1)?.runId },
    [APPLICATION_WRITER]: {
      id: answers[0]?.sessionId,
      runId: answers[1]?.runId,
    },
  });
}
