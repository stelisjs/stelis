import {
  CronTriggered,
  RunAgentSession,
  WorkflowStarted,
} from "stelisjs/events";
import { app, dispatch, emit, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListSearches } from "../../commands/commands.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { saved } from "../given.ts";
import { eventually, searchRun, stageSessions } from "../sessions.ts";

export default {
  description:
    "starts one run of the searches in the target when the schedule comes, whose stage session reads the active searches",
  given: [saved(1), saved(2, false), saved(3)],
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  await emit(CronTriggered, {
    processManager: "runSchedule",
    expression: jobSearch.schedule,
    scheduledAt: new Date().toISOString(),
  });
  await eventually(() => expect(stageSessions()).toHaveLength(1));
  expect(
    app()
      .log.filter((entry) => WorkflowStarted.is(entry))
      .map(({ payload }) => payload),
  ).toEqual([
    {
      workflowRunId: expect.any(String),
      key: expect.any(String),
      title: "Search",
      workflow: "search",
      parts: [
        { id: "find-ads", requires: [] },
        { id: "deduplicate", requires: ["find-ads"] },
      ],
      stages: [
        {
          part: "find-ads",
          stage: "FindAds",
          command: RunAgentSession.name,
        },
        {
          part: "deduplicate",
          stage: "Deduplicate",
          command: RunAgentSession.name,
        },
      ],
      input: {},
      supervisor: ASSISTANT,
    },
  ]);
  expect(stageSessions()[0]).toMatchObject({
    workflowRunId: searchRun()?.workflowRunId,
    cwd: jobSearch.target,
    prompt: expect.stringContaining(
      "Run the active searches with the `job-search:find-ads` skill.",
    ),
  });
  const criteria = "Senior TypeScript, remote in the EU";
  expect(await dispatch(ListSearches, {})).toEqual({
    searches: [
      { searchNum: 1, name: "Search 1", criteria },
      { searchNum: 3, name: "Search 3", criteria },
    ],
  });
}
