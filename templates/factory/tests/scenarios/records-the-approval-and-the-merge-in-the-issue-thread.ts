import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { Merge, StartIssue } from "../../commands/commands.ts";
import { chatEntries, ran, stepStatusesIn, withoutSteps } from "../entries.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;
const { threadId } = threadOf(issueNum);

export const steps = passing();

export default {
  description:
    "records in the thread that the issue waits for approval, and then its merge",
  given: writtenWithThread(issueNum),
  when: [
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    Merge.create({ issueNum }),
  ],
} satisfies Scenario;

export function expectAnswers() {
  expect(withoutSteps(chatEntries())).toMatchObject([
    { id: threadId, from: "bot", text: "Issue #1" },
    ...ran(issueNum, "Setup", "succeeded"),
    ...ran(issueNum, "Implement", "succeeded"),
    ...ran(issueNum, "Simplify", "succeeded"),
    ...ran(issueNum, "Format", "succeeded"),
    ...ran(issueNum, "Lint", "succeeded"),
    ...ran(issueNum, "Test", "succeeded"),
    ...ran(
      issueNum,
      "Commit",
      "waiting-approval",
      "Commit succeeded, waiting for your approval",
    ),
    ...ran(issueNum, "Merge", "succeeded"),
  ]);
  expect(stepStatusesIn(issueNum)).toEqual(Array(8).fill("done"));
}
