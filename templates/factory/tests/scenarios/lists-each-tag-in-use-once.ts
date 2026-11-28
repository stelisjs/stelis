import { expect } from "vitest";
import { dispatch, type Scenario } from "stelisjs/testing";
import { ListTags, TagIssue } from "../../commands/commands.ts";
import { IssueCreated, IssueTagged } from "../../events/events.ts";

export default {
  description: "lists each tag that an issue has once, without removed tags",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueTagged.create({ issueNum: 1, tags: ["ui", "chat"] }),
    IssueCreated.create({ issueNum: 2 }),
    IssueTagged.create({ issueNum: 2, tags: ["chat", "server error"] }),
    IssueCreated.create({ issueNum: 3 }),
  ],
  when: [TagIssue.create({ issueNum: 2, tags: ["chat"] })],
} satisfies Scenario;

export async function expectAnswers() {
  expect(await dispatch(ListTags, {})).toEqual({ tags: ["chat", "ui"] });
}
