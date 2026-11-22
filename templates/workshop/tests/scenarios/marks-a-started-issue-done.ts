import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { MarkIssueDone } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import type { State } from "../../ui/workshop/state.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Write an overview");

export default {
  description: "marks a started issue done and keeps it",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Write an overview",
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [MarkIssueDone.create({ issueNum })],
  expectUiState: {
    issues: {
      [issueNum]: { status: "done", title: "Write an overview", branch },
    },
  },
} satisfies Scenario<State>;
