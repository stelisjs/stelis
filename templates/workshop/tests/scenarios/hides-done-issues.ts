import type { Scenario } from "stelisjs/testing";
import { SetSidebarOptions } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "hides the done issues from the sidebar",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueWritten.create({ issueNum: 1, title: "Add a log" }),
  ],
  when: [SetSidebarOptions.create({ hideDone: true })],
  expectUiState: { sidebar: { grouped: true, hideDone: true } },
} satisfies Scenario<State>;
