import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { chatSessions, message } from "../sessions.ts";

const issueNum = 1;
const { threadId } = threadOf(issueNum);

export default {
  description:
    "answers the thread of an issue whose Setup still runs from the project directory",
  given: writtenWithThread(issueNum),
  when: [
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    message("What changed?", threadId),
  ],
  expectProjection: [
    chatSessions,
    {
      threads: [0],
      threadSessions: [{ cwd: undefined, toldOfWorktree: false }],
    },
  ],
} satisfies Scenario;
