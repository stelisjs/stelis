import type { Scenario } from "stelisjs/testing";
import { DuplicateIssue } from "../../commands/commands.ts";
import { issue } from "../../projections/issueProjection.ts";
import type { State } from "../../ui/workshop/state.ts";
import { issueTree, prompt, title } from "../issueTree.ts";

export default {
  description: "duplicates an issue beside it and keeps it open",
  given: issueTree,
  when: [
    DuplicateIssue.create({
      issueNum: 2,
      workflow: "markdown",
      close: false,
      replace: false,
    }),
  ],
  expectProjection: [issue(4), { issues: { 4: { title, prompt } } }],
  expectUiState: {
    issues: {
      2: { status: "open", parent: 1 },
      3: { parent: 2 },
      4: { status: "open", parent: undefined },
    },
  },
} satisfies Scenario<State>;
