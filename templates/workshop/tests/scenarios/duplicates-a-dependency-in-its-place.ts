import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { AddIssueDependency, DuplicateIssue } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";
import { prompt, title } from "../issueTree.ts";

const { branch, directory } = branchOf(2, title);

export default {
  description:
    "duplicates a dependency in its place under the issue it is a dependency of",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
    WorktreeCreated.create({
      issueNum: 2,
      prompt,
      title,
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [
    AddIssueDependency.create({ issueNum: 1, dependsOn: 2 }),
    DuplicateIssue.create({ issueNum: 2, workflow: "markdown" }),
  ],
  expectProjection: [
    issueList,
    {
      issues: {
        2: { status: "done", parent: undefined },
        3: { status: "open", parent: 1 },
      },
    },
  ],
} satisfies Scenario;
