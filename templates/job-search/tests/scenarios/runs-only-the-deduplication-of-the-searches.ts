import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { saved } from "../given.ts";
import { askedFor, eventually, searchRun, sessionsOf } from "../sessions.ts";

export default {
  description:
    "runs only the parts RunSearches names, so a run can go on with the deduplication alone",
  given: [saved(1)],
  when: [RunSearches.create({ scenarios: ["deduplicate"] })],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(1));
  expect(askedFor("find-ads")).toEqual([]);
  expect(askedFor("deduplicate")).toHaveLength(1);
  expect(searchRun()).toMatchObject({
    stages: [{ workflow: "deduplicate", stage: "Deduplicate" }],
    steps: [{ stage: "Deduplicate", status: "running" }],
  });
}
