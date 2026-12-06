import { join } from "node:path";
import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { StartApplication } from "../../commands/commands.ts";
import { jobSearch } from "../../job-search.config.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  stageSessions,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant((session) => session.finish());

export default {
  description:
    "starts the application of a job again as a new run for the job, in which each part resumes its own conversation of the first run",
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
  const again = workflowOfJob(1)!;
  const cwd = join(jobSearch.worktreeRoot, "1-acme-senior-engineer");
  const sessions = stageSessions();
  expect(sessions).toHaveLength(6);
  const parts = {
    "research-job": "Research",
    "tailor-cv": "WriteCv",
    "answer-form": "AnswerForm",
  };
  for (const [part, stage] of Object.entries(parts)) {
    const [started, resumed] = sessions.filter((each) => each.stage === stage);
    expect(started).toMatchObject({
      workflowRunId: first.workflowRunId,
      part,
      sessionId: started?.runId,
      cwd,
    });
    expect(resumed).toMatchObject({
      workflowRunId: again.workflowRunId,
      part,
      sessionId: started?.sessionId,
      cwd,
    });
    expect(resumed?.runId).not.toBe(started?.runId);
    expect(again.sessions[part]).toEqual({
      id: started?.sessionId,
      runId: resumed?.runId,
    });
  }
  expect(
    new Set(
      sessions
        .filter(({ workflowRunId }) => workflowRunId === first.workflowRunId)
        .map(({ sessionId }) => sessionId),
    ).size,
  ).toBe(3);
}
