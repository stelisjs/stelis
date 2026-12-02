import { CronTriggered } from "stelisjs/events";
import { app, emit, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { SearchRunStarted } from "../../events/events.ts";
import { RESEARCHER } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { saved, searchThread } from "../given.ts";
import { systemMessages } from "../sessions.ts";

export default {
  description: "runs every active search when the schedule comes",
  given: [...saved(1), ...saved(2, false), ...saved(3)],
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  await emit(CronTriggered, {
    processManager: "runSchedule",
    expression: jobSearch.schedule,
    scheduledAt: new Date().toISOString(),
  });
  expect(
    app()
      .log.filter((entry) => SearchRunStarted.is(entry))
      .map(({ payload }) => payload),
  ).toEqual([{ searchNum: 1 }, { searchNum: 3 }]);
  expect(
    systemMessages()
      .filter(({ mentions }) => mentions.includes(RESEARCHER))
      .map(({ threadId, content }) => [threadId, content]),
  ).toEqual([
    [
      searchThread(1).threadId,
      "@researcher run this search: Search 1\n\nSenior TypeScript, remote in the EU",
    ],
    [
      searchThread(3).threadId,
      "@researcher run this search: Search 3\n\nSenior TypeScript, remote in the EU",
    ],
  ]);
}
