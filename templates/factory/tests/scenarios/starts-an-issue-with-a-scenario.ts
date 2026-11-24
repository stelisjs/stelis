import type { Scenario } from "stelisjs/testing";
import {
  CreateIssue,
  StartIssue,
  WriteIssue,
} from "../../commands/commands.ts";
import { factory } from "../../factory.config.ts";
import { issues } from "../../projections/issues.ts";

const issueNum = 1;

export default {
  description:
    "starts an issue on its own branch and worktree with the stages of its scenario",
  when: [
    CreateIssue.create({}),
    WriteIssue.create({ issueNum, title: "Add a log", prompt: "Log it." }),
    StartIssue.create({ issueNum, scenario: "plan-implement-review" }),
  ],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          branch: "factory/1-add-a-log",
          worktree: `${factory.worktreeRoot}/1-add-a-log`,
          stages: [
            "Setup",
            "Plan",
            "Implement",
            "Review",
            "Format",
            "Lint",
            "Test",
            "Commit",
            "Merge",
          ],
          steps: [{ stage: "Setup", status: "running" }],
        },
      },
    },
  ],
} satisfies Scenario;
