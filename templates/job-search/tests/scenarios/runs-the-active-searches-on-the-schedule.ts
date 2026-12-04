import { CronTriggered, WorkflowStarted } from "stelisjs/events";
import { app, dispatch, emit, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListSearches } from "../../commands/commands.ts";
import { RESEARCHER, SEARCHES_CHANNEL } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { saved } from "../given.ts";
import { eventually, sessionsOf, systemMessages } from "../sessions.ts";

export default {
  description:
    "starts one run at the top of the searches channel when the schedule comes, and the researcher reads the active searches",
  given: [saved(1), saved(2, false), saved(3)],
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  await emit(CronTriggered, {
    processManager: "runSchedule",
    expression: jobSearch.schedule,
    scheduledAt: new Date().toISOString(),
  });
  await eventually(() => expect(sessionsOf(RESEARCHER)).toHaveLength(1));
  expect(
    app()
      .log.filter((entry) => WorkflowStarted.is(entry))
      .map(({ payload }) => payload),
  ).toEqual([
    {
      workflowRunId: expect.any(String),
      channelId: SEARCHES_CHANNEL,
      workflow: "search",
      stages: [
        { workflow: "find-ads", stage: "FindAds", bot: "researcher" },
        { workflow: "deduplicate", stage: "Deduplicate", bot: "deduplicator" },
      ],
      input: {},
    },
  ]);
  const asked = systemMessages().find(({ mentions }) =>
    mentions.includes(RESEARCHER),
  );
  expect(asked).toMatchObject({
    channelId: SEARCHES_CHANNEL,
    content: "@researcher run the active searches",
  });
  expect(asked).not.toHaveProperty("threadId");
  expect(sessionsOf(RESEARCHER)[0]).not.toHaveProperty("threadId");
  const criteria = "Senior TypeScript, remote in the EU";
  expect(await dispatch(ListSearches, {})).toEqual({
    searches: [
      { searchNum: 1, name: "Search 1", criteria },
      { searchNum: 3, name: "Search 3", criteria },
    ],
  });
}
