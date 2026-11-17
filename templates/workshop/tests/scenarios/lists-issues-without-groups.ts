import type { Scenario } from "stelisjs/testing";
import { SetSidebarOptions } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "lists the issues without grouping them by status",
  given: [
    IssueCreated.create({ issueNum: 1 }),
    IssueWritten.create({ issueNum: 1, title: "Add a log" }),
    IssueCreated.create({ issueNum: 2 }),
    IssueWritten.create({ issueNum: 2, title: "Add a login page" }),
  ],
  when: [SetSidebarOptions.create({ grouped: false })],
  expectUiState: { sidebar: { grouped: false } },
} satisfies Scenario<State>;
