import { chatProjection } from "stelisjs";
import type { Scenario } from "stelisjs/testing";
import { Merge, StartIssue } from "../../commands/commands.ts";
import { ran } from "../entries.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;
const { chatId, threadId } = threadOf(issueNum);

export const steps = passing();

export default {
  description:
    "records in the thread that the issue waits for approval, and then its merge",
  given: writtenWithThread(issueNum),
  when: [
    StartIssue.create({ issueNum, scenario: "implement-simplify" }),
    Merge.create({ issueNum }),
  ],
  expectProjection: [
    chatProjection,
    {
      chats: {
        [chatId]: [
          { id: threadId, from: "bot", text: "Issue #1" },
          ...ran(issueNum, "Setup", "succeeded"),
          ...ran(issueNum, "Implement", "succeeded"),
          ...ran(issueNum, "Simplify", "succeeded"),
          ...ran(issueNum, "Format", "succeeded"),
          ...ran(issueNum, "Lint", "succeeded"),
          ...ran(issueNum, "Test", "succeeded"),
          ...ran(
            issueNum,
            "Commit",
            "waiting-approval",
            "Commit succeeded, waiting for your approval",
          ),
          ...ran(issueNum, "Merge", "succeeded"),
        ],
      },
    },
  ],
} satisfies Scenario;
