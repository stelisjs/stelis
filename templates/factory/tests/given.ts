import { ChatMessageSent } from "stelisjs/events";
import { stelisBot } from "../bots/stelis.ts";
import { IssueCreated, IssueStarted, IssueWritten } from "../events/events.ts";
import type { IssueThread } from "../events/schema.ts";
import { factory } from "../factory.config.ts";
import { stagesOf } from "../handlers/startIssue.ts";
import { chatId, chatOpened } from "./sessions.ts";

export const written = (issueNum: number, thread?: IssueThread) => [
  IssueCreated.create({
    issueNum,
    ...(thread === undefined ? {} : { thread }),
  }),
  IssueWritten.create({ issueNum, title: "Add a log", prompt: "Log it." }),
];

export const threadOf = (issueNum: number): IssueThread => ({
  chatId,
  threadId: `issue-${issueNum}`,
});

export const writtenWithThread = (...issueNums: number[]) => [
  chatOpened,
  ...issueNums.flatMap((issueNum) => [
    ChatMessageSent.create({
      chatId,
      bot: stelisBot.id,
      messageId: threadOf(issueNum).threadId,
      content: `Issue #${issueNum}`,
    }),
    ...written(issueNum, threadOf(issueNum)),
  ]),
];

export function started(
  issueNum: number,
  id = "implement-simplify",
  worktree = factory.target,
) {
  const scenario = factory.scenarios.find((each) => each.id === id)!;
  return [
    ...written(issueNum),
    IssueStarted.create({
      issueNum,
      ...stagesOf(scenario),
      branch: `factory/${issueNum}-add-a-log`,
      worktree,
    }),
  ];
}
