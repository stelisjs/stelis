import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { LoadScreenshot, LoadScreenshots } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import type { State } from "../../ui/workshop/state.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Show screenshots");
const worktree = join(workshop.worktreeRoot, directory);
const recording = join(workshop.recordings[0]!, "creates-an-issue");
const first = join(recording, "01-NewIssue.png");
const second = join(recording, "02-SelectIssue.png");

mkdirSync(join(worktree, recording), { recursive: true });
writeFileSync(join(worktree, first), "first");
writeFileSync(join(worktree, second), "second");
writeFileSync(join(worktree, recording, "notes.txt"), "");

export default {
  description:
    "lists an issue's screenshots by scenario and reads the one it shows",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Show screenshots",
      branch,
      worktree,
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [
    LoadScreenshots.create({ issueNum }),
    LoadScreenshot.create({ issueNum, file: second }),
  ],
  expectUiState: {
    screenshots: {
      [issueNum]: {
        scenarios: [
          {
            directory: recording,
            name: "creates-an-issue",
            screenshots: [
              { command: "NewIssue", file: first },
              { command: "SelectIssue", file: second },
            ],
          },
        ],
        images: {
          [second]: `data:image/png;base64,${Buffer.from("second").toString("base64")}`,
        },
      },
    },
  },
} satisfies Scenario<State>;
