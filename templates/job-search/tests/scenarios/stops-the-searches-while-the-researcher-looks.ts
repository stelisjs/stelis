import { StopWorkflow } from "stelisjs/events";
import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { DEDUPLICATOR } from "../../events/schema.ts";
import { saved } from "../given.ts";
import { searchRun, sessionsOf, systemMessages } from "../sessions.ts";

export default {
  description:
    "stopping while the researcher looks ends the run of the searches as stopped, and the deduplicator is not asked",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await dispatch(StopWorkflow, { workflowRunId: searchRun()!.workflowRunId });
  expect(searchRun()).toMatchObject({
    status: "failed",
    stopped: true,
    steps: [{ stage: "FindAds", status: "failed", stopped: true }],
  });
  expect(sessionsOf(DEDUPLICATOR)).toEqual([]);
  expect(systemMessages().map(({ content }) => content)).toContain(
    "Find ads stopped",
  );
}
