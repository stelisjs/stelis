import type { Scenario } from "stelisjs/testing";
import { AddIssueDependency } from "../../commands/commands.ts";
import { IssueCreated, IssueParentSet } from "../../events/events.ts";
import { issue } from "../../projections/issueProjection.ts";

export default {
  description:
    "reads an issue on its own after it moves from a parent to another issue",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
    IssueCreated.create({ issueNum: 3 }),
    IssueParentSet.create({ issueNum: 3, parent: 1 }),
  ],
  when: [AddIssueDependency.create({ issueNum: 2, dependsOn: 3 })],
  expectProjection: [issue(3), { issues: { 3: { parent: 2 } } }],
} satisfies Scenario;
