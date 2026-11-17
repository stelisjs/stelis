import type { Scenario } from "stelisjs/testing";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issues } from "../../projections/issuesProjection.ts";

const issueNum = 1;

export default {
  description: "starts an issue with a description alone",
  given: [IssueCreated.create({ issueNum })],
  when: [SetupWorktree.create({ issueNum, title: " ", prompt: "Untitled" })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          status: "open",
          branch: "issue-1",
          worktree: `${workshop.worktreeRoot}/issue-1`,
        },
      },
    },
  ],
} satisfies Scenario;
