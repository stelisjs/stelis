import type { Scenario } from "stelisjs/testing";
import { DuplicateIssue } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { issueTree, title } from "../issueTree.ts";

export default {
  description: "duplicates an issue in its place and closes it",
  given: issueTree,
  when: [DuplicateIssue.create({ issueNum: 2, workflow: "markdown" })],
  expectProjection: [
    issueList,
    {
      issues: {
        2: { status: "done", parent: undefined },
        3: { parent: 4 },
        4: { status: "open", parent: 1, title, workflow: { id: "markdown" } },
      },
    },
  ],
} satisfies Scenario;
