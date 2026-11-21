import type { Scenario } from "stelisjs/testing";
import { AddIssueDependency } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "rejects a dependency that makes a loop",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2, dependencyOf: 1 }),
    IssueCreated.create({ issueNum: 3, dependencyOf: 2 }),
  ],
  when: [AddIssueDependency.create({ issueNum: 3, dependsOn: 1 })],
  rejected: "Issue #3 cannot depend on #1: #1 already depends on #3.",
  expectProjection: [issueList, { issues: { 1: { parent: undefined } } }],
} satisfies Scenario;
