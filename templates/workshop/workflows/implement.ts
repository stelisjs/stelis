import { WorkflowStepFailure, defineWorkflow, type WorkflowContext } from "stelisjs";
import type { EventDef } from "stelisjs/events";
import type { z } from "zod";
import {
  ImplementationExited,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
} from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import type { Workshop } from "../workshop.ts";

export interface Session {
  sessionId: string;
  command: string;
}

export interface Exit {
  finished: boolean;
  exitCode?: number;
  reason?: string;
}

export interface RunEvents {
  started: EventDef<string, z.ZodType<{ taskId: string; runId: string; sessionId: string }>>;
  exited: EventDef<string, z.ZodType<{ taskId: string } & Exit>>;
}

export async function run(
  { execute }: WorkflowContext,
  cwd: string,
  command: (runId: string) => Promise<string>,
): Promise<Exit> {
  try {
    await execute({ command: ({ runId }) => command(runId), cwd, result: {} });
    return { finished: true };
  } catch (error) {
    const data = error instanceof WorkflowStepFailure ? error.data : {};
    const exitCode = typeof data["exitCode"] === "number" ? data["exitCode"] : undefined;
    return exitCode === 0
      ? { finished: true, exitCode }
      : {
          finished: false,
          exitCode,
          reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
        };
  }
}

export async function runClaude(
  ctx: WorkflowContext,
  events: RunEvents,
  taskId: string,
  worktree: string,
  session: (runId: string) => Session,
): Promise<Exit> {
  const exit = await run(ctx, worktree, async (runId) => {
    const { sessionId, command } = session(runId);
    await ctx.emit(events.started.create({ taskId, runId, sessionId }));
    return command;
  });
  await ctx.emit(events.exited.create({ taskId, ...exit }));
  return exit;
}

const implementation: RunEvents = {
  started: ImplementationRunStarted,
  exited: ImplementationExited,
};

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
      await runClaude(ctx, implementation, taskId, worktree, newSession(workshop, prompt));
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
        implementation,
        task.taskId,
        worktree,
        payload.newSession || !sessionId
          ? newSession(workshop, prompt)
          : () => ({ sessionId, command: workshop.resume(sessionId) }),
      );
    },
  });
