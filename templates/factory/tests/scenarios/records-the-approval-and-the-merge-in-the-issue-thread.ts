import { dispatch, state, type Scenario } from "stelisjs/testing";
import { expect, vi } from "vitest";
import { Merge, StartIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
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
  when: [StartIssue.create({ issueNum, scenario: "implement-simplify" })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => {
    expect(state(issues).issues[issueNum]!.status).toBe("waiting-approval");
  }, 10_000);
  await dispatch(Merge, { issueNum });
  expect(withoutSteps(chatEntries())).toMatchObject([
    { id: threadId, from: "system", text: "Issue #1" },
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
  expect(stepStatusesIn(issueNum)).toEqual(Array(7).fill("done"));
}
