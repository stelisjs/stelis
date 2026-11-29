import { ThreadDirectorySet } from "stelisjs/events";
import { expectEvents, type Scenario } from "stelisjs/testing";
import { vi } from "vitest";
import { StartIssue } from "../../commands/commands.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { issueWorktree } from "../sessions.ts";
import { exiting } from "../steps.ts";

export const steps = exiting(/^pnpm install /, 0);

const issueNum = 1;

export default {
  description:
    "sets the issue's worktree as the directory of its thread once Setup is done",
  given: writtenWithThread(issueNum),
  when: [StartIssue.create({ issueNum, scenario: "implement-simplify" })],
} satisfies Scenario;

export async function expectAnswers() {
  await vi.waitFor(() => {
    expectEvents(ThreadDirectorySet, [
      { ...threadOf(issueNum), cwd: issueWorktree },
    ]);
  }, 10_000);
}
