import type { Scenario } from "stelisjs/testing";
import { SetIssueParent } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "rejects a parent that depends on the issue",
  given: [IssueCreated.create({ issueNum: 1 }), IssueCreated.create({ issueNum: 2, parent: 1 })],
  when: [SetIssueParent.create({ issueNum: 1, parent: 2 })],
  rejected: "Issue #1 cannot go under #2: that would make a loop.",
  expectProjection: [issueList, { issues: { 1: { parent: undefined } } }],
} satisfies Scenario;
