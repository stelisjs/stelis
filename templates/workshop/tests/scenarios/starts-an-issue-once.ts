import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Once");

export default {
  description: "starts an issue once",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Once",
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [SetupWorktree.create({ issueNum, title: "Twice" })],
  rejected: "The issue is already being implemented.",
} satisfies Scenario;
