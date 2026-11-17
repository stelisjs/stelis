import type { Scenario } from "stelisjs/testing";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";

const issueNum = 1;

export default {
  description: "starts under the title the issue has when the start names none",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, title: "Add a login page" }),
  ],
  when: [SetupWorktree.create({ issueNum, title: "", prompt: "With email." })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          status: "open",
          title: "Add a login page",
          branch: "issue/1-add-a-login-page",
        },
      },
    },
  ],
} satisfies Scenario;
