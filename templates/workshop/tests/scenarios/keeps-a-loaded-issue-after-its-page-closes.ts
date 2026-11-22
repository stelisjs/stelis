import type { Scenario } from "stelisjs/testing";
import {
  CloseIssueView,
  LoadIssue,
  SelectIssue,
  WriteIssue,
} from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description:
    "keeps a loaded issue after its page closes and follows what is written to it",
  given: [IssueCreated.create({ issueNum })],
  when: [
    SelectIssue.create({ issueNum }),
    LoadIssue.create({ issueNum }),
    CloseIssueView.create({}),
    WriteIssue.create({
      issueNum,
      title: "Add a login page",
      prompt: "With email.",
    }),
  ],
  expectUiState: {
    selected: undefined,
    loaded: {
      [issueNum]: {
        state: {
          issues: {
            [issueNum]: { title: "Add a login page", prompt: "With email." },
          },
        },
      },
    },
  },
} satisfies Scenario<State>;
