import type { Scenario } from "stelisjs/testing";
import { CloseIssueView, SelectIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description: "opens an issue's page and closes it",
  given: [IssueCreated.create({ issueNum })],
  when: [
    SelectIssue.create({ issueNum, page: "issue" }),
    CloseIssueView.create({}),
  ],
  expectUiState: { selected: undefined, page: undefined },
} satisfies Scenario<State>;
