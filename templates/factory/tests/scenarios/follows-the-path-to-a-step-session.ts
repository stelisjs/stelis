import type { Scenario } from "stelisjs/testing";
import { FollowPath } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";

const issueNum = 1;

export default {
  description: "opens the issue, the step and the session its path names",
  given: started(issueNum),
  when: [FollowPath.create({ path: "/issue/1/step/implement/session" })],
  expectUiState: {
    selected: issueNum,
    text: undefined,
    stepId: "implement",
    session: true,
  },
} satisfies Scenario<State>;
