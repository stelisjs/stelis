import type { Scenario } from "stelisjs/testing";
import { CloseIssue, OpenIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/factory/state.ts";

const issueNum = 1;

export default {
  description: "closes the open issue and the step it showed",
  given: [IssueCreated.create({ issueNum })],
  when: [OpenIssue.create({ issueNum, text: true }), CloseIssue.create({})],
  expectUiState: { selected: undefined, text: undefined, stepId: undefined },
} satisfies Scenario<State>;
