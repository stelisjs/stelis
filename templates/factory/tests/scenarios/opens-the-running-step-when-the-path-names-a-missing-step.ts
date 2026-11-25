import type { Scenario } from "stelisjs/testing";
import { FollowPath, Setup } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";

const issueNum = 1;

export default {
  description:
    "opens the tab of the running step when the path names no step of the issue",
  given: started(issueNum),
  when: [
    Setup.create({ issueNum }),
    FollowPath.create({ path: "/issue/1/step/gone" }),
  ],
  expectUiState: { selected: issueNum, stepId: "gone", tab: "Setup" },
} satisfies Scenario<State>;
