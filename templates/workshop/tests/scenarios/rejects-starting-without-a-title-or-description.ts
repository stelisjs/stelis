import type { Scenario } from "stelisjs/testing";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

const issueNum = 1;

export default {
  description: "does not start an issue without a title or a description",
  given: [IssueCreated.create({ issueNum })],
  when: [SetupWorktree.create({ issueNum, title: " ", prompt: " " })],
  rejected: /title or a description/,
  expectProjection: [issueList, { issues: { [issueNum]: { status: "new" } } }],
} satisfies Scenario;
