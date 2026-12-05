import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { saved } from "../given.ts";
import {
  askedFor,
  assistant,
  eventually,
  searchRun,
  sessionsOf,
  systemMessages,
} from "../sessions.ts";

export const steps = assistant((session) => session.finish("Done."));

export default {
  description:
    "runs each start of the searches as a run of its own, where the assistant works in the target in a session of that run",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(searchRun()?.status).toBe("succeeded"));
  const first = searchRun()!;
  expect(first).toMatchObject({
    key: first.workflowRunId,
    title: "Search",
    cwd: jobSearch.target,
    supervisor: ASSISTANT,
  });
  expect(askedFor("find-ads")).toMatchObject([
    {
      workflowRunId: first.workflowRunId,
      cwd: jobSearch.target,
      prompt: expect.stringContaining(
        "Run the active searches with the `job-search:find-ads` skill.",
      ),
    },
  ]);
  expect(askedFor("deduplicate")).toMatchObject([
    {
      workflowRunId: first.workflowRunId,
      cwd: jobSearch.target,
      prompt: expect.stringContaining(
        "Check the new ads with the `job-search:deduplicate` skill.",
      ),
    },
  ]);

  await dispatch(RunSearches, {});

  await eventually(() =>
    expect(searchRun()).toMatchObject({
      workflowRunId: expect.not.stringMatching(first.workflowRunId),
      status: "succeeded",
    }),
  );
  const second = searchRun()!;
  expect(second.key).toBe(second.workflowRunId);
  const sessions = sessionsOf(ASSISTANT);
  expect(
    sessions.map(({ workflowRunId, cwd }) => [workflowRunId, cwd]),
  ).toEqual([
    [first.workflowRunId, jobSearch.target],
    [first.workflowRunId, jobSearch.target],
    [second.workflowRunId, jobSearch.target],
    [second.workflowRunId, jobSearch.target],
  ]);
  expect(sessions.map(({ sessionId }) => sessionId)).toEqual([
    sessions[0]?.runId,
    sessions[0]?.runId,
    sessions[2]?.runId,
    sessions[2]?.runId,
  ]);
  expect(systemMessages()).toEqual([]);
}
