import type { Scenario } from "stelisjs/testing";
import { AddIssueDependency } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "moves a dependency to another issue",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
    IssueCreated.create({ issueNum: 3, dependencyOf: 1 }),
  ],
  when: [AddIssueDependency.create({ issueNum: 2, dependsOn: 3 })],
  expectProjection: [issueList, { issues: { 3: { parent: 2 } } }],
} satisfies Scenario;
