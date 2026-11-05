import { defineWorkflow, WorkflowStepFailure } from "stelisjs";
import {
  ImplementationExited,
  ImplementationRunStarted,
  ImplementationStarted,
} from "../events/events.ts";
import type { Workshop } from "../workshop.ts";

export const implement = (workshop: Workshop) =>
  defineWorkflow({
    name: "implement",
    trigger: ImplementationStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { execute, emit }) => {
      const { taskId, prompt, worktree } = payload;
      try {
        const { exitCode } = await execute({
          command: async ({ runId }) => {
            await emit(ImplementationRunStarted.create({ taskId, runId }));
            return workshop.implement(prompt);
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
    },
  });
