import type { Scenario } from "stelisjs/testing";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

const issueNum = 1;

export default {
  description: "starts only a workflow the config lists",
  given: [IssueCreated.create({ issueNum })],
  when: [
    SetupWorktree.create({ issueNum, title: "Unknown", workflow: "nope" }),
  ],
  rejected: 'There is no workflow "nope".',
  expectProjection: [issueList, { issues: { [issueNum]: { status: "new" } } }],
} satisfies Scenario;
