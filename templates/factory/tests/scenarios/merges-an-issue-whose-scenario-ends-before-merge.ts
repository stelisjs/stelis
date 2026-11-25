import type { Scenario } from "stelisjs/testing";
import { Merge } from "../../commands/commands.ts";
import { IssueStarted } from "../../events/events.ts";
import { factory } from "../../factory.config.ts";
import { issues } from "../../projections/issues.ts";
import { written } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

export default {
  description: "merges an issue whose scenario ends before Merge",
  given: [
    ...written(issueNum),
    IssueStarted.create({
      issueNum,
      stages: ["Setup", "Implement", "Commit"],
      models: {},
      branch: `factory/${issueNum}-add-a-log`,
      worktree: factory.target,
    }),
  ],
  when: [Merge.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          status: "merged",
          steps: [{ stage: "Merge", status: "done" }],
        },
      },
    },
  ],
} satisfies Scenario;
