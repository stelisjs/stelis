import type { Scenario } from "stelisjs/testing";
import { LoadIssue, SelectIssue, WriteIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

const issueNum = 1;

export default {
  description: "writes the title and the description of an open issue",
  given: [IssueCreated.create({ issueNum })],
  when: [
    SelectIssue.create({ issueNum }),
    LoadIssue.create({ issueNum }),
    WriteIssue.create({
      issueNum,
      title: "Add a login page",
      prompt: "With email.",
    }),
  ],
  expectUiState: {
    selected: issueNum,
    issues: { [issueNum]: { status: "new", title: "Add a login page" } },
    loaded: {
      [issueNum]: {
        state: { issues: { [issueNum]: { prompt: "With email." } } },
      },
    },
  },
} satisfies Scenario<State>;
