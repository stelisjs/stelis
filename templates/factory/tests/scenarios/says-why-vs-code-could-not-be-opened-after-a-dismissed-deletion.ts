import type { Scenario } from "stelisjs/testing";
import {
  DeleteIssue,
  DismissNotice,
  OpenInVsCode,
  OpenIssue,
} from "../../commands/commands.ts";
import { deletedNoticeId, type State } from "../../ui/factory/state.ts";
import { started, written } from "../given.ts";
import { exiting } from "../steps.ts";

const reason = "zsh: command not found: code";

export const steps = exiting(/^code /, 127, reason);

export default {
  description:
    "says why VS Code could not be opened after the notice of a deleted issue was dismissed",
  given: [...written(1), ...started(2)],
  when: [
    OpenIssue.create({ issueNum: 1 }),
    DeleteIssue.create({ issueNum: 1 }),
    DismissNotice.create({ id: deletedNoticeId(1) }),
    OpenIssue.create({ issueNum: 2 }),
    OpenInVsCode.create({ issueNum: 2 }),
  ],
  failed: reason,
  expectUiState: {
    selected: 2,
    notices: [{ type: "error", message: reason }],
  },
} satisfies Scenario<State>;
