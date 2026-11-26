import type { Scenario } from "stelisjs/testing";
import { CloseIssue, OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const issueNum = 1;

export default {
  description: "closes the open issue and the step it showed",
  given: [IssueCreated.create({ issueNum })],
  when: [
    OpenIssue.create({ issueNum, stepId: "setup", session: true }),
    CloseIssue.create({}),
  ],
  expectUiState: { selected: undefined, stepId: undefined, session: undefined },
} satisfies Scenario<State>;
