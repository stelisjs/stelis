import { ChannelSystemMessagePosted } from "stelisjs/events";
import { IssueCreated, IssueStarted, IssueWritten } from "../events/events.ts";
import type { IssueThread } from "../events/schema.ts";
import { factory } from "../factory.config.ts";
import { stagesOf } from "../handlers/startIssue.ts";
import { channelId } from "./sessions.ts";

export const written = (issueNum: number, thread?: IssueThread) => [
  IssueCreated.create({
    issueNum,
    ...(thread === undefined ? {} : { thread }),
  }),
  IssueWritten.create({ issueNum, title: "Add a log", prompt: "Log it." }),
];

export const threadOf = (issueNum: number): IssueThread => ({
  channelId,
  threadId: `issue-${issueNum}`,
});

export const writtenWithThread = (...issueNums: number[]) =>
  issueNums.flatMap((issueNum) => [
    ChannelSystemMessagePosted.create({
      channelId,
      messageId: threadOf(issueNum).threadId,
      content: `Issue #${issueNum}`,
      mentions: [],
    }),
    ...written(issueNum, threadOf(issueNum)),
  ]);

function issueStarted(issueNum: number, id: string, worktree: string) {
  const scenario = factory.scenarios.find((each) => each.id === id)!;
  return IssueStarted.create({
    issueNum,
    ...stagesOf(scenario),
    branch: `factory/${issueNum}-add-a-log`,
    worktree,
  });
}

export function started(
  issueNum: number,
  id = "implement-simplify",
  worktree = factory.target,
) {
  return [...written(issueNum), issueStarted(issueNum, id, worktree)];
}

export const startedWithThread = (issueNum: number) => [
  ...writtenWithThread(issueNum),
  issueStarted(issueNum, "implement-simplify", factory.target),
];
