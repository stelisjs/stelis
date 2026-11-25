import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import {
  chatSessions,
  issueThreadId,
  issueWithThread,
  message,
} from "../sessions.ts";

export default {
  description:
    "answers the thread of an issue whose Setup still runs from the project directory",
  given: issueWithThread,
  when: [
    StartIssue.create({ issueNum: 1, scenario: "implement-simplify" }),
    message("What changed?", issueThreadId),
  ],
  expectProjection: [
    chatSessions,
    {
      threads: [0],
      threadSessions: [{ cwd: undefined, toldOfWorktree: false }],
    },
  ],
} satisfies Scenario;
