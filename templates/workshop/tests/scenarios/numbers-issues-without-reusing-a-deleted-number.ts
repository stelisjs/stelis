import type { Scenario } from "stelisjs/testing";
import { CreateIssue, DeleteIssue } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default {
  description:
    "numbers issues from 1 and never reuses a deleted issue's number",
  when: [
    CreateIssue.create({}),
    CreateIssue.create({}),
    DeleteIssue.create({ issueNum: 2 }),
    CreateIssue.create({}),
  ],
  expectProjection: [
    issueList,
    {
      issues: { 1: { status: "new" }, 2: undefined, 3: { status: "new" } },
      last: 3,
    },
  ],
} satisfies Scenario;
