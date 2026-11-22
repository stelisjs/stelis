import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import {
  IssueCreated,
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
  description: "links a session to the step it serves and stays on that step",
  given: [
    ...started,
    StepStarted.create({
      issueNum,
      stepId: "c1",
      step: "commit",
      kind: "commit",
      stage: "commit",
    }),
    StepStarted.create({
      issueNum,
      stepId: "s1",
      step: "empty",
      name: "commit",
      kind: "agent",
      forStep: "c1",
    }),
  ],
  when: [],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          at: "c1",
          steps: [
            { stepId: "c1", session: "s1" },
            { stepId: "s1", kind: "agent", name: "commit", status: "running" },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
