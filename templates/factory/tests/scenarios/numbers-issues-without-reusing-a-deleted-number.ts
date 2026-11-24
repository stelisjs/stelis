import type { Scenario } from "stelisjs/testing";
import { CreateIssue, DeleteIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";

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
    issues,
    { issues: { 1: { title: "" }, 2: undefined, 3: { title: "" } }, last: 3 },
  ],
} satisfies Scenario;
