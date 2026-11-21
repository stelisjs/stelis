import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { CommitIssue } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Add a log");
const worktree = join(workshop.worktreeRoot, directory);
mkdirSync(worktree, { recursive: true });

export default {
  description: "fails a started step with the reason its handler throws",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Add a log",
      branch,
      worktree,
      base: "0123456789abcdef",
      claude: {},
      workflow: { id: "implement", name: "Implement", stages: [] },
    }),
  ],
  when: [CommitIssue.create({ issueNum, sessionType: "commit" })],
  failed: /not a git repository/,
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          steps: [
            {
              step: "commit",
              kind: "commit",
              status: "failed",
              output: expect.stringMatching(/not a git repository/),
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
