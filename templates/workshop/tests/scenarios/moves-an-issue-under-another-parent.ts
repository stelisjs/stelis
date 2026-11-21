import type { Scenario } from "stelisjs/testing";
import { SetIssueParent } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "moves an issue under another parent",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
    IssueCreated.create({ issueNum: 3, parent: 1 }),
  ],
  when: [SetIssueParent.create({ issueNum: 3, parent: 2 })],
  expectProjection: [issueList, { issues: { 3: { parent: 2 } } }],
} satisfies Scenario;
