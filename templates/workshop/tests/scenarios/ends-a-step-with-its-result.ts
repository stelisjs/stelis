import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import {
  IssueCreated,
  StepEnded,
  StepStarted,
  WorktreeCreated,
} from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Add a log");

const started = [
  IssueCreated.create({ issueNum }),
  WorktreeCreated.create({
    issueNum,
    prompt: "",
    title: "Add a log",
    branch,
    worktree: join(workshop.worktreeRoot, directory),
    base: "0123456789abcdef",
    claude: {},
    workflow: outlineOf(workshop.workflows[0]!),
  }),
];

export default {
  description: "ends a step with its outcome, output, commit and message",
  given: [
    ...started,
    StepStarted.create({
      issueNum,
      stepId: "c1",
      step: "commit",
      kind: "commit",
      stage: "commit",
    }),
    StepEnded.create({
      issueNum,
      stepId: "c1",
      outcome: "done",
      output: "1 file changed",
      sha: "fedcba9876543210",
      message: "Add a log",
    }),
  ],
  when: [],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          steps: [
            {
              stepId: "c1",
              status: "done",
              output: "1 file changed",
              sha: "fedcba9876543210",
              message: "Add a log",
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
