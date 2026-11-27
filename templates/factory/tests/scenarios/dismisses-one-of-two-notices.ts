import type { Scenario } from "stelisjs/testing";
import {
  DeleteIssue,
  DismissNotice,
  OpenIssue,
} from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { deletedNoticeId, type State } from "../../ui/factory/state.ts";

export default {
  description: "dismisses one of two notices and keeps the other",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueCreated.create({ issueNum: 2 }),
  ],
  when: [
    OpenIssue.create({ issueNum: 1 }),
    DeleteIssue.create({ issueNum: 1 }),
    OpenIssue.create({ issueNum: 2 }),
    DeleteIssue.create({ issueNum: 2 }),
    DismissNotice.create({ id: deletedNoticeId(1) }),
  ],
  expectUiState: {
    notices: [
      {
        id: deletedNoticeId(2),
        type: "info",
        message: "Issue #2 was deleted.",
      },
    ],
  },
} satisfies Scenario<State>;
