import type { Scenario } from "stelisjs/testing";
import { OpenIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";

const issueNum = 1;

export default {
  description: "opens an issue, a step of it and the step's session",
  given: started(issueNum),
  when: [
    OpenIssue.create({ issueNum }),
    OpenIssue.create({ issueNum, stepId: "implement" }),
    OpenIssue.create({ issueNum, stepId: "implement", session: true }),
  ],
  expectUiState: {
    selected: issueNum,
    text: undefined,
    stepId: "implement",
    session: true,
  },
} satisfies Scenario<State>;
