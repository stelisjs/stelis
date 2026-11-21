import type { Scenario } from "stelisjs/testing";
import { SetIssueParent } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "makes a sub-issue a top-level issue",
  given: [IssueCreated.create({ issueNum: 1 }), IssueCreated.create({ issueNum: 2, parent: 1 })],
  when: [SetIssueParent.create({ issueNum: 2 })],
  expectProjection: [issueList, { issues: { 2: { parent: undefined } } }],
} satisfies Scenario;
