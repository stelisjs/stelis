import { chatProjection } from "stelisjs";
import { state, type FakeBot, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { AddJobAd, RunSearch } from "../../commands/commands.ts";
import { DEDUPLICATOR, RESEARCHER } from "../../events/schema.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { saved } from "../given.ts";
import { sessionsOf } from "../sessions.ts";

export const bots: Record<string, FakeBot> = {
  [RESEARCHER]: async (session) => {
    await session.tool(AddJobAd, {
      searchNum: 1,
      url: "https://jobs.example.com/1",
      title: "Senior engineer",
      company: "Acme",
      location: "Zagreb",
      remote: "remote",
      seniority: "senior",
      employment: "full-time",
      stack: ["TypeScript"],
      source: "LinkedIn",
      summary: "Builds the editor.",
      description: "Build the editor.",
    });
    await session.say("Added 1 ad.", { done: true });
  },
};

export default {
  description:
    "asks the deduplicator in its direct message once the researcher is done",
  given: saved(1),
  when: [RunSearch.create({ searchNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => expect(sessionsOf(DEDUPLICATOR)).toHaveLength(1));
  const chats = state(chatProjection);
  const direct = chats.direct[DEDUPLICATOR]!;
  expect(chats.chats[direct]).toEqual([
    expect.objectContaining({ from: "system", text: "check the new ads" }),
  ]);
  expect(sessionsOf(DEDUPLICATOR)[0]).toMatchObject({ channelId: direct });
  expect(state(jobSearchProjection).searches[1]).toMatchObject({
    running: false,
    lastRunAt: expect.any(String),
  });
}
