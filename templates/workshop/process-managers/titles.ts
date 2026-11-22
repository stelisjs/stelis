import { defineProcessManager } from "stelisjs";
import { UpdateIssueTitle } from "../commands/commands.ts";
import {
  IssueStarted,
  IssueWritten,
  WorktreeCreated,
} from "../events/events.ts";

export const titleStartedIssue = defineProcessManager({
  trigger: [WorktreeCreated, IssueStarted],
  where: ({ payload }) => Boolean(payload.prompt.trim()),
  handler: async ({ payload }) => {
    await UpdateIssueTitle.send(
      { issueNum: payload.issueNum },
      { await: false },
    );
  },
});

export const titleEditedIssue = defineProcessManager({
  trigger: [IssueWritten],
  where: ({ payload }) => Boolean(payload.prompt?.trim()),
  debounce: 10_000,
  concurrency: { key: ({ payload }) => payload.issueNum },
  handler: async ({ payload }) => {
    await UpdateIssueTitle.send(
      { issueNum: payload.issueNum },
      { await: false },
    );
  },
});
