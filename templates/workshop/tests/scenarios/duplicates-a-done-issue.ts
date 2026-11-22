import type { Scenario } from "stelisjs/testing";
import { DuplicateIssue } from "../../commands/commands.ts";
import { IssueMarkedDone } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { issueTree } from "../issueTree.ts";

export default {
  description: "duplicates a done issue",
  given: [...issueTree, IssueMarkedDone.create({ issueNum: 2 })],
  when: [DuplicateIssue.create({ issueNum: 2, workflow: "markdown" })],
  expectProjection: [
    issueList,
    { issues: { 2: { status: "done" }, 4: { status: "open" } } },
  ],
} satisfies Scenario;
