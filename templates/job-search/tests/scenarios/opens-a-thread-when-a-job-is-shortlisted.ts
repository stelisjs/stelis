import { chatProjection } from "stelisjs";
import { state, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { SetJobAdStatus } from "../../commands/commands.ts";
import { JOBS_CHANNEL } from "../../events/schema.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { ad } from "../given.ts";

const thread = {
  channelId: JOBS_CHANNEL,
  threadId: expect.any(String),
};

export default {
  description:
    "opens the job's thread in the jobs channel when the job is shortlisted",
  given: [ad(1)],
  when: [SetJobAdStatus.create({ jobNum: 1, status: "shortlisted" })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(
    () =>
      expect(state(jobSearchProjection).jobs[1]).toMatchObject({
        title: "Senior engineer",
        company: "Acme",
        thread,
        steps: [],
      }),
    { timeout: 10_000 },
  );
  const { threadId } = state(jobSearchProjection).jobs[1]!.thread;
  expect(state(chatProjection).chats[JOBS_CHANNEL]).toEqual([
    { id: threadId, from: "system", text: "Job #1: Senior engineer at Acme" },
  ]);
}
