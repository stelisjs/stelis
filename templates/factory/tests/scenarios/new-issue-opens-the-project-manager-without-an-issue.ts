import type { Scenario } from "stelisjs/testing";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description:
    "a new issue opens the project manager's direct message and creates no issue",
  when: [NewIssue.create({})],
  expectUiState: {
    draft: true,
    selected: undefined,
    issues: {},
    last: 0,
  },
} satisfies Scenario<State>;
