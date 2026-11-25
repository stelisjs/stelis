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
    "starts the first session of an issue's thread in its worktree when Setup is done",
  given: issueWithThread,
  when: [
    StartIssue.create({ issueNum: 1, scenario: "implement-simplify" }),
    message("What is the last commit?", issueThreadId),
  ],
  expectProjection: [
    chatSessions,
    {
      threads: [0],
      threadSessions: [{ cwd: issueWorktree, toldOfWorktree: true }],
    },
  ],
} satisfies Scenario;
