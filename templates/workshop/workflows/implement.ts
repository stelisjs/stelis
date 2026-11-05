import { defineWorkflow, WorkflowStepFailure, type WorkflowContext } from "stelisjs";
import {
  ImplementationExited,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
} from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import type { Workshop } from "../workshop.ts";

interface Session {
  sessionId: string;
  command: string;
}

async function runClaude(
  { execute, emit }: WorkflowContext,
  taskId: string,
  worktree: string,
  session: (runId: string) => Session,
) {
  try {
    const { exitCode } = await execute({
      command: async ({ runId }) => {
        const { sessionId, command } = session(runId);
        await emit(ImplementationRunStarted.create({ taskId, runId, sessionId }));
        return command;
      },
      cwd: worktree,
    });
    await emit(ImplementationExited.create({ taskId, exitCode }));
  } catch (error) {
    const data = error instanceof WorkflowStepFailure ? error.data : {};
    await emit(
      ImplementationExited.create({
        taskId,
        exitCode: typeof data["exitCode"] === "number" ? data["exitCode"] : undefined,
        reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
      }),
    );
  }
}

const newSession = (workshop: Workshop, prompt: string) => (runId: string) => ({
  sessionId: runId,
  command: workshop.implement(prompt, runId),
});

export const implement = (workshop: Workshop) =>
  defineWorkflow({
    name: "implement",
    trigger: ImplementationStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const { taskId, prompt, worktree } = payload;
      await runClaude(ctx, taskId, worktree, newSession(workshop, prompt));
    },
  });

export const reopen = (workshop: Workshop) =>
  defineWorkflow({
    name: "reopen",
    trigger: ImplementationReopened,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const task = findTask(await ctx.fold(tasks), payload.taskId);
      const { worktree = "", prompt, sessionId = "" } = task;
      await runClaude(
        ctx,
        task.taskId,
        worktree,
        payload.newSession || !sessionId
          ? newSession(workshop, prompt)
          : () => ({ sessionId, command: workshop.resume(sessionId) }),
      );
    },
  });
