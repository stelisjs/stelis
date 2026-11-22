import type { Scenario } from "stelisjs/testing";
import { AddIssueDependency } from "../../commands/commands.ts";
import { IssueCreated, IssueParentSet } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "folds a parent set on an issue like the dependency it names",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
    IssueCreated.create({ issueNum: 3 }),
    IssueParentSet.create({ issueNum: 2, parent: 1 }),
  ],
  when: [AddIssueDependency.create({ issueNum: 1, dependsOn: 3 })],
  expectProjection: [
    issueList,
    { issues: { 2: { parent: 1 }, 3: { parent: 1 } } },
  ],
} satisfies Scenario;
