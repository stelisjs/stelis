import { chatProjection } from "stelisjs";
import {
  dispatch,
  expectProjection,
  state,
  type Scenario,
} from "stelisjs/testing";
import { expect } from "vitest";
import { GetIssue, StartIssue } from "../../commands/commands.ts";
import { StageEntry } from "../../events/schema.ts";
import { chatEntries, ran, stepStatusesIn, withoutSteps } from "../entries.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { chatSessions, message } from "../sessions.ts";
import { passing } from "../steps.ts";

const issueNum = 1;
const { channelId, threadId } = threadOf(issueNum);

export const steps = passing([/vp check/, "unused import"]);

export default {
  description:
    "records each stage start and end in the thread of the issue, among its messages",
  given: writtenWithThread(issueNum),
  when: [
    message("Start it.", threadId),
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    message("Why did it fail?", threadId),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  expect(withoutSteps(chatEntries())).toMatchObject([
    { id: threadId, from: "system", text: "Issue #1" },
    { from: "user", text: "Start it.", threadId },
    { from: "bot", text: "Done.", threadId },
    ...ran(issueNum, "Setup", "succeeded"),
    ...ran(issueNum, "Implement", "succeeded"),
    ...ran(issueNum, "Simplify", "succeeded"),
    ...ran(issueNum, "Format", "succeeded"),
    ...ran(issueNum, "Lint", "failed"),
    { from: "user", text: "Why did it fail?", threadId },
    { from: "bot", text: "Done.", threadId },
  ]);
  expect(stepStatusesIn(issueNum)).toEqual([
    "done",
    "done",
    "done",
    "done",
    "failed",
  ]);
  const entries = state(chatProjection).chats[channelId]!.flatMap(({ data }) =>
    data === undefined ? [] : [StageEntry.parse(data)],
  );
  const issue = await dispatch(GetIssue, { issueNum });
  expect(entries.map(({ stepId }) => stepId)).toEqual(
    issue.steps.flatMap(({ id }) => [id, id]),
  );
  expectProjection(chatSessions, { root: [], threads: [0, 1] });
}
