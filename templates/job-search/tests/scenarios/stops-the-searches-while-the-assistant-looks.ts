import { StopWorkflow } from "stelisjs/events";
import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { saved } from "../given.ts";
import { askedFor, notices, searchRun } from "../sessions.ts";

export default {
  description:
    "stopping while the assistant looks for ads ends the run of the searches as stopped, starts no deduplication and tells the assistant nothing",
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
  expect(askedFor("deduplicate")).toEqual([]);
  expect(notices()).toEqual([]);
}
