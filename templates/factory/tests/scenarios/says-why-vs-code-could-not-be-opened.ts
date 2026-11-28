import type { Scenario } from "stelisjs/testing";
import { OpenInVsCode } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { exiting } from "../steps.ts";

const issueNum = 1;
const reason = "zsh: command not found: code";

export const steps = exiting(/^code /, 127, reason);

export default {
  description: "says why VS Code could not be opened",
  given: started(issueNum),
  when: [OpenInVsCode.create({ issueNum })],
  failed: reason,
  expectUiState: { notices: [{ type: "error", message: reason }] },
} satisfies Scenario<State>;
