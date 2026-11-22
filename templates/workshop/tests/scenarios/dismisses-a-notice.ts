import type { Scenario } from "stelisjs/testing";
import {
  DiscardIssue,
  DismissNotice,
  SelectIssue,
} from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description: "dismisses the notice that the open issue was deleted",
  given: [IssueCreated.create({ issueNum })],
  when: [
    SelectIssue.create({ issueNum }),
    DiscardIssue.create({ issueNum, runIds: [] }),
    DismissNotice.create({ id: "1" }),
  ],
  expectUiState: { notices: [] },
} satisfies Scenario<State>;
