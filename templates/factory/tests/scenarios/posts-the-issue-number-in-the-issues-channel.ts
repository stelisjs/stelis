import { state, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { issuesChannel } from "../../channels/issues.ts";
import { CreateIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issues } from "../../projections/issues.ts";
import { chatEntries } from "../entries.ts";

export default {
  description:
    "creates an issue under a system message with its number at the top of the issues channel",
  given: [IssueCreated.create({ issueNum: 1 })],
  when: [CreateIssue.create({})],
} satisfies Scenario;

export function expectAnswers() {
  const { thread } = state(issues).issues[2]!;
  expect(thread).toEqual({
    channelId: issuesChannel.id,
    threadId: expect.any(String),
  });
  expect(chatEntries()).toMatchObject([
    { id: thread!.threadId, from: "system", text: "Issue #2" },
  ]);
}
