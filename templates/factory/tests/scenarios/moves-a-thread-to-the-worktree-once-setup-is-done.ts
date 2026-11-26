import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { chatSessions, issueWorktree, message } from "../sessions.ts";
import { exiting } from "../steps.ts";

export const steps = exiting(/^pnpm install /, 0);

const issueNum = 1;
const { threadId } = threadOf(issueNum);

export default {
  description:
    "answers the thread of an issue from a new session in its worktree once Setup is done",
  given: writtenWithThread(issueNum),
  when: [
    message("Add a log.", threadId),
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    message("What is the last commit?", threadId),
    message("And the one before it?", threadId),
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
