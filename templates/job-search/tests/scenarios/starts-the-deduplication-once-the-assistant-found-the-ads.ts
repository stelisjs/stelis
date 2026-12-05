import { app, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobAd, RunSearches } from "../../commands/commands.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { jobSearch } from "../../job-search.config.ts";
import { saved } from "../given.ts";
import {
  askedFor,
  assistant,
  bySkill,
  eventually,
  searchRun,
  sessionsOf,
} from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "find-ads": async (session) => {
      await app().send(
        AddJobAd.create({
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
        }),
        { runId: session.runId },
      );
      await session.finish("Added 1 ad.");
    },
  }),
);

export default {
  description:
    "starts the deduplication once the assistant found the ads, in the session it looked for them in",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(sessionsOf(ASSISTANT)).toHaveLength(2));
  const [found, deduplication] = sessionsOf(ASSISTANT);
  expect(deduplication).toMatchObject({
    workflowRunId: searchRun()?.workflowRunId,
    sessionId: found?.sessionId,
    cwd: jobSearch.target,
  });
  expect(askedFor("deduplicate")).toMatchObject([
    {
      runId: deduplication?.runId,
      prompt: expect.stringContaining(
        "Check the new ads with the `job-search:deduplicate` skill.",
      ),
    },
  ]);
  expect(searchRun()).toMatchObject({
    workflow: "search",
    status: "running",
    done: ["find-ads"],
    steps: [
      {
        stage: "FindAds",
        status: "succeeded",
        bot: ASSISTANT,
        message: "Added 1 ad.",
      },
      { stage: "Deduplicate", status: "running", bot: ASSISTANT },
    ],
  });
}
