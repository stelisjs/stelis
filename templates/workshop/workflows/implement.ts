import { defineWorkflow } from "stelisjs";
import {
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
} from "../events/events.ts";
import { findIssue, issues } from "../events/projection.ts";
import { claude, claudeFlags, type Workshop } from "../workshop.ts";

export const implement = (workshop: Workshop) =>
  defineWorkflow({
    name: "implement",
    trigger: ImplementationStarted,
    concurrency: { limit: Infinity },
    handler: async (
      { payload: { issueNum, prompt, worktree, claude: options } },
      { execute, emit },
    ) => {
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(ImplementationRunStarted.create({ issueNum, runId, sessionId: runId }));
          return claude(workshop.url, ...claudeFlags(options), "--session-id", runId, prompt);
        },
      });
    },
  });

export const reopen = (workshop: Workshop) =>
  defineWorkflow({
    name: "reopen",
    trigger: ImplementationReopened,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const issue = findIssue(await fold(issues), payload.issueNum);
      const { issueNum, worktree = "", prompt, claude: options = {} } = issue;
      const resume = payload.newSession ? undefined : issue.sessionId;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(
            ImplementationRunStarted.create({ issueNum, runId, sessionId: resume ?? runId }),
          );
          if (!resume)
            return claude(workshop.url, ...claudeFlags(options), "--session-id", runId, prompt);
          const next = payload.prompt === undefined ? [] : [payload.prompt];
          return claude(workshop.url, ...claudeFlags(options), "--resume", resume, ...next);
        },
      });
    },
  });
