import type { Scenario } from "stelisjs/testing";
import { RemoveIssueDependency } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description: "makes a sub-issue a top-level issue",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2, dependencyOf: 1 }),
  ],
  when: [RemoveIssueDependency.create({ issueNum: 1, dependsOn: 2 })],
  expectProjection: [issueList, { issues: { 2: { parent: undefined } } }],
} satisfies Scenario;
