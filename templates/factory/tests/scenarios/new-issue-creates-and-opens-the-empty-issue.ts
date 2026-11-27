import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description:
    "a new issue is created empty and opened, with no thread open in the factory chat",
  when: [NewIssue.create({})],
  expectUiState: {
    selected: 1,
    thread: undefined,
    issues: {
      1: {
        title: "",
        prompt: "",
        stages: [],
        thread: { chatId: expect.any(String), threadId: expect.any(String) },
      },
    },
  },
} satisfies Scenario<State>;
