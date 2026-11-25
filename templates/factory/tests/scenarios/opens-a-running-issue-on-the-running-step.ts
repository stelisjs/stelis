import type { Scenario } from "stelisjs/testing";
import { OpenIssue, Setup } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";

const issueNum = 1;

export default {
  description: "opens a running issue on the tab of the step that runs",
  given: started(issueNum),
  when: [Setup.create({ issueNum }), OpenIssue.create({ issueNum })],
  expectUiState: {
    selected: issueNum,
    stepId: undefined,
    tab: "Setup",
    issues: { [issueNum]: { status: "running" } },
  },
} satisfies Scenario<State>;
