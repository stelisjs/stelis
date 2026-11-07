import { defineWorkflow } from "stelisjs";
import {
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
  TurnEnded,
} from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import { claude, type Workshop } from "../workshop.ts";

export const implement = (workshop: Workshop) =>
  defineWorkflow({
    name: "implement",
    trigger: ImplementationStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload: { taskId, prompt, worktree } }, { execute, emit }) => {
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(ImplementationRunStarted.create({ taskId, runId, sessionId: runId }));
          return claude(workshop.url, "--session-id", runId, prompt);
        },
        endOn: TurnEnded,
      });
    },
  });

export const reopen = (workshop: Workshop) =>
  defineWorkflow({
    name: "reopen",
    trigger: ImplementationReopened,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      const { taskId, worktree = "", prompt } = task;
      const resume = payload.newSession ? undefined : task.sessionId;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(
            ImplementationRunStarted.create({ taskId, runId, sessionId: resume ?? runId }),
          );
          return resume
            ? claude(workshop.url, "--resume", resume)
            : claude(workshop.url, "--session-id", runId, prompt);
        },
        endOn: TurnEnded,
      });
    },
  });
