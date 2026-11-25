import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Commit, Merge, OpenIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

export default {
  description: "merges the issue approved from the Merge tab and stays there",
  given: started(issueNum),
  when: [
    Commit.create({ issueNum }),
    OpenIssue.create({ issueNum }),
    Merge.create({ issueNum }),
  ],
  expectUiState: {
    tab: "Merge",
    issues: {
      [issueNum]: {
        status: "merged",
        steps: [
          { stage: "Commit" },
          { stage: "Merge", status: "done", sha: expect.any(String) },
        ],
      },
    },
  },
} satisfies Scenario<State>;
