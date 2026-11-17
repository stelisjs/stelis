import { defineProcessManager } from "stelisjs";
import { UpdateIssueTitle } from "../commands/commands.ts";
import { IssueWritten, WorktreeCreated } from "../events/events.ts";

export const titleStartedIssue = defineProcessManager({
  trigger: [WorktreeCreated],
  where: ({ payload }) => Boolean(payload.prompt.trim()),
  handler: async ({ payload }, { sendCommand }) => {
    await sendCommand(UpdateIssueTitle.create({ issueNum: payload.issueNum }), { await: false });
  },
});

export const titleEditedIssue = defineProcessManager({
  trigger: [IssueWritten],
  where: ({ payload }) => Boolean(payload.prompt?.trim()),
  debounce: 10_000,
  concurrency: { key: ({ payload }) => payload.issueNum },
  handler: async ({ payload }, { sendCommand }) => {
    await sendCommand(UpdateIssueTitle.create({ issueNum: payload.issueNum }), { await: false });
  },
});
