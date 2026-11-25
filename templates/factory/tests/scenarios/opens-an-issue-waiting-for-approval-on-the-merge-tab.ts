import type { Scenario } from "stelisjs/testing";
import { Commit, OpenIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

export default {
  description: "opens an issue that waits for approval on the Merge tab",
  given: started(issueNum),
  when: [Commit.create({ issueNum }), OpenIssue.create({ issueNum })],
  expectUiState: {
    selected: issueNum,
    stepId: undefined,
    tab: "Merge",
    issues: { [issueNum]: { status: "waiting-approval" } },
  },
} satisfies Scenario<State>;
