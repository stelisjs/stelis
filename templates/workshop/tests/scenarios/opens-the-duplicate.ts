import type { Scenario } from "stelisjs/testing";
import { StartOver } from "../../commands/commands.ts";
import type { State } from "../../ui/workshop/state.ts";
import { issueTree } from "../issueTree.ts";

export default {
  description: "starts an issue over and opens the duplicate",
  given: issueTree,
  when: [StartOver.create({ issueNum: 2, workflow: "markdown" })],
  expectUiState: { selected: 4 },
} satisfies Scenario<State>;
