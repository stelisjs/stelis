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

const commit = StepStarted.create({
  issueNum,
  stepId: "c1",
  step: "commit",
  kind: "commit",
  stage: "commit",
});

export default {
  description: "restarts a step that has a row without adding another",
  given: [
    ...started,
    commit,
    StepEnded.create({
      issueNum,
      stepId: "c1",
      outcome: "failed",
      output: "Not rebased.",
    }),
    commit,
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
              status: "running",
              output: undefined,
              endedAt: undefined,
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
