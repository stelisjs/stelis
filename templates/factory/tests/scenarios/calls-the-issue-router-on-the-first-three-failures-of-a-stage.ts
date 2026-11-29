import {
  BOT_SESSION_RUN_TYPE,
  ChannelSystemMessagePosted,
  RunStarted,
} from "stelisjs/events";
import {
  app,
  expectFailed,
  type FakeBot,
  type Scenario,
} from "stelisjs/testing";
import { expect, vi } from "vitest";
import { issueRouter } from "../../bots/issueRouter.ts";
import { Lint } from "../../commands/commands.ts";
import { startedWithThread, threadOf } from "../given.ts";
import { exiting } from "../steps.ts";

const issueNum = 1;
const { threadId } = threadOf(issueNum);

export const steps = exiting(/vp check/, 1, "unused import");

export const bots: Record<string, FakeBot> = {
  [issueRouter.id]: (session) => session.say("Sent the failure to Implement."),
};

export default {
  description:
    "calls the issue router into the thread on the first three failures of a stage, and not on the fourth",
  given: startedWithThread(issueNum),
  when: [],
} satisfies Scenario;

const routerSessions = () =>
  app().log.filter(
    (entry) =>
      RunStarted.is(entry) &&
      entry.payload.runType === BOT_SESSION_RUN_TYPE &&
      entry.payload.tags["bot"] === issueRouter.id &&
      entry.payload.tags["threadId"] === threadId,
  );

export async function expectAnswers() {
  for (const failure of [1, 2, 3, 4]) {
    await expectFailed(Lint, { issueNum }, /unused import/);
    await vi.waitFor(() => {
      expect(routerSessions()).toHaveLength(Math.min(failure, 3));
    }, 10_000);
  }
  const failed = app()
    .log.filter((entry) => ChannelSystemMessagePosted.is(entry))
    .map(({ payload }) => payload)
    .filter(({ data }) => data?.["status"] === "failed");
  expect(
    failed.map(({ threadId, mentions }) => ({ threadId, mentions })),
  ).toEqual([
    { threadId, mentions: [issueRouter.id] },
    { threadId, mentions: [issueRouter.id] },
    { threadId, mentions: [issueRouter.id] },
    { threadId, mentions: [] },
  ]);
}
