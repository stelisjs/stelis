import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import {
  chatSessions,
  issueThreadId,
  issueWithThread,
  issueWorktree,
  message,
} from "../sessions.ts";
import { exiting } from "../steps.ts";

export const steps = exiting(/^pnpm install /, 0);

export default {
  description:
    "answers the thread of an issue from a new session in its worktree once Setup is done",
  given: issueWithThread,
  when: [
    message("Add a log.", issueThreadId),
    StartIssue.create({ issueNum: 1, scenario: "implement-simplify" }),
    message("What is the last commit?", issueThreadId),
    message("And the one before it?", issueThreadId),
  ],
  expectProjection: [
    chatSessions,
    {
      threads: [0, 1, 1],
      threadSessions: [
        { cwd: undefined, toldOfWorktree: false },
        { cwd: issueWorktree, toldOfWorktree: true },
        { cwd: issueWorktree, toldOfWorktree: false },
      ],
    },
  ],
} satisfies Scenario;
