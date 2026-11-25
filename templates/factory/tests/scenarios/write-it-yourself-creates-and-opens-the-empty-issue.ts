import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { NewIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";

export default {
  description:
    "write it yourself creates the empty issue and opens it, with no thread open in the factory chat",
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
