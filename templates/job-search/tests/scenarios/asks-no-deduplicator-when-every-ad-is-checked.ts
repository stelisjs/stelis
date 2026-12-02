import { CommandHandled } from "stelisjs/events";
import { app, state, type FakeBot, type Scenario } from "stelisjs/testing";
import { chatProjection } from "stelisjs";
import { expect, vi } from "vitest";
import { Deduplicate, RunSearch } from "../../commands/commands.ts";
import { JobAdChecked } from "../../events/events.ts";
import { DEDUPLICATOR, RESEARCHER } from "../../events/schema.ts";
import { ad, saved } from "../given.ts";
import { sessionsOf } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [RESEARCHER]: (session) => session.say("Added no ads.", { done: true }),
};

export default {
  description: "asks no deduplicator when every ad is checked",
  given: [...saved(1), ad(1), JobAdChecked.create({ jobNum: 1 })],
  when: [RunSearch.create({ searchNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  const asked = () =>
    app()
      .log.filter(
        (entry) =>
          CommandHandled.is(entry) &&
          entry.payload.command === Deduplicate.name,
      )
      .map((entry) => (CommandHandled.is(entry) ? entry.payload.result : {}));
  await vi.waitFor(() => expect(asked()).toEqual([{ asked: false }]));
  expect(state(chatProjection).direct[DEDUPLICATOR]).toBeUndefined();
  expect(sessionsOf(DEDUPLICATOR)).toEqual([]);
}
