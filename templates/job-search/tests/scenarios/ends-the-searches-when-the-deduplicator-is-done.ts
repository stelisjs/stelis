import type { FakeBot, Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { DEDUPLICATOR, RESEARCHER } from "../../events/schema.ts";
import { saved } from "../given.ts";
import { eventually, searchRun } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [RESEARCHER]: (session) => session.say("Added no ads.", { done: true }),
  [DEDUPLICATOR]: (session) =>
    session.say("There was nothing to check.", { done: true }),
};

export default {
  description:
    "ends the run of the searches as succeeded once the deduplicator is done",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(searchRun()).toMatchObject({
      status: "succeeded",
      done: ["find-ads", "deduplicate"],
    }),
  );
}
