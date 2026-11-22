import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { ApproveStage } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Wait");
const planned = workshop.workflows.find(
  ({ id }) => id === "plan-implement-review",
)!;

export default {
  description: "approves only a stage that is an approval",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Wait",
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(planned),
    }),
  ],
  when: [ApproveStage.create({ issueNum, stage: "plan" })],
  rejected: "There is no such approval.",
} satisfies Scenario;
