import type { Scenario } from "stelisjs/testing";
import { RemoveIssueDependency } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issue } from "../../projections/issueProjection.ts";

export default {
  description: "reads an issue on its own after it is removed as a dependency",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2, dependencyOf: 1 }),
  ],
  when: [RemoveIssueDependency.create({ issueNum: 1, dependsOn: 2 })],
  expectProjection: [issue(2), { issues: { 2: { parent: undefined } } }],
} satisfies Scenario;
