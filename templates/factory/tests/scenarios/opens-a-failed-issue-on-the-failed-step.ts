import type { Scenario } from "stelisjs/testing";
import { OpenIssue, Setup } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, "unused import"]);

export default {
  description: "opens a failed issue on the tab of the step that failed",
  given: started(issueNum),
  when: [Setup.create({ issueNum }), OpenIssue.create({ issueNum })],
  expectUiState: {
    selected: issueNum,
    stepId: undefined,
    tab: "Lint",
    issues: { [issueNum]: { status: "failed" } },
  },
} satisfies Scenario<State>;
