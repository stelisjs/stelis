import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches, StopSearches } from "../../commands/commands.ts";
import { DEDUPLICATOR } from "../../events/schema.ts";
import { saved } from "../given.ts";
import { searchRun, sessionsOf, systemMessages } from "../sessions.ts";

export default {
  description:
    "stopping while the researcher looks ends the run of the searches as stopped, and the deduplicator is not asked",
  given: [saved(1)],
  when: [RunSearches.create({}), StopSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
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
