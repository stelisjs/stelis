import type { FakeBot, Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobAd, RunSearches } from "../../commands/commands.ts";
import {
  DEDUPLICATOR,
  RESEARCHER,
  SEARCHES_CHANNEL,
} from "../../events/schema.ts";
import { saved } from "../given.ts";
import {
  eventually,
  searchRun,
  sessionsOf,
  systemMessages,
} from "../sessions.ts";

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
    "asks the deduplicator at the top of the searches channel once the researcher is done",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(DEDUPLICATOR)).toHaveLength(1));
  expect(sessionsOf(DEDUPLICATOR)[0]).toMatchObject({
    channelId: SEARCHES_CHANNEL,
  });
  expect(sessionsOf(DEDUPLICATOR)[0]).not.toHaveProperty("threadId");
  expect(
    systemMessages().find(({ mentions }) => mentions.includes(DEDUPLICATOR)),
  ).toMatchObject({
    channelId: SEARCHES_CHANNEL,
    content: "@deduplicator check the new ads",
    data: { workflow: "deduplicate", stage: "Deduplicate", status: "started" },
  });
  expect(searchRun()).toMatchObject({
    workflow: "search",
    status: "running",
    done: ["find-ads"],
    steps: [
      { stage: "FindAds", status: "succeeded", bot: RESEARCHER },
      { stage: "Deduplicate", status: "running", bot: DEDUPLICATOR },
    ],
  });
}
