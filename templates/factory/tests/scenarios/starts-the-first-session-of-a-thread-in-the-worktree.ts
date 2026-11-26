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
    "starts the first session of an issue's thread in its worktree when Setup is done",
  given: writtenWithThread(issueNum),
  when: [
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    message("What is the last commit?", threadId),
  ],
  expectProjection: [
    chatSessions,
    {
      threads: [0],
      threadSessions: [{ cwd: issueWorktree, toldOfWorktree: true }],
    },
  ],
} satisfies Scenario;
