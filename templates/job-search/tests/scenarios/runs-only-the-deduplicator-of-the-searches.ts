import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { DEDUPLICATOR, RESEARCHER } from "../../events/schema.ts";
import { saved } from "../given.ts";
import { eventually, searchRun, sessionsOf } from "../sessions.ts";

export default {
  description:
    "runs only the scenarios RunSearches names, so a run can go on with the deduplicator alone",
  given: [saved(1)],
  when: [RunSearches.create({ scenarios: ["deduplicate"] })],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(DEDUPLICATOR)).toHaveLength(1));
  expect(sessionsOf(RESEARCHER)).toEqual([]);
  expect(searchRun()).toMatchObject({
    stages: [{ workflow: "deduplicate", stage: "Deduplicate" }],
    steps: [{ stage: "Deduplicate", status: "running" }],
  });
}
