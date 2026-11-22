import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Add a log");
const worktree = join(workshop.worktreeRoot, directory);

export default {
  description: "rewrites a started issue and keeps its branch and worktree",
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
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [
    WriteIssue.create({
      issueNum,
      title: "Add a login page",
      prompt: "With email.",
    }),
  ],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          status: "open",
          title: "Add a login page",
          prompt: "With email.",
          branch,
          worktree,
        },
      },
    },
  ],
} satisfies Scenario;
