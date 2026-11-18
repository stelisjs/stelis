import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { LoadScreenshots } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import type { State } from "../../ui/workshop/state.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Nothing recorded");

export default {
  description: "reads no screenshots for an issue that recorded none",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Nothing recorded",
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [LoadScreenshots.create({ issueNum })],
  expectUiState: { screenshots: { [issueNum]: { scenarios: [], images: {} } } },
} satisfies Scenario<State>;
