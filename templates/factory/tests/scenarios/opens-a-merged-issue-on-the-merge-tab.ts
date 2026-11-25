import type { Scenario } from "stelisjs/testing";
import { Commit, Merge, OpenIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

export default {
  description: "opens a merged issue on the Merge tab",
  given: started(issueNum),
  when: [
    Commit.create({ issueNum }),
    Merge.create({ issueNum }),
    OpenIssue.create({ issueNum }),
  ],
  expectUiState: {
    selected: issueNum,
    stepId: undefined,
    tab: "Merge",
    issues: { [issueNum]: { status: "merged" } },
  },
} satisfies Scenario<State>;
