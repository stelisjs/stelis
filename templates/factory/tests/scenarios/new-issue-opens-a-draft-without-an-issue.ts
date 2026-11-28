import type { Scenario } from "stelisjs/testing";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description:
    "a new issue opens a draft with no number and creates no issue, with no thread open in the factory chat",
  when: [NewIssue.create({})],
  expectUiState: {
    draft: true,
    selected: undefined,
    thread: undefined,
    issues: {},
    last: 0,
  },
} satisfies Scenario<State>;
