import { defineWorkflow } from "stelisjs";
import { PreviewExited, PreviewRunStarted, PreviewStarted } from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import type { Workshop } from "../workshop.ts";
import { run } from "./implement.ts";

export const preview = (workshop: Workshop) =>
  defineWorkflow({
    name: "preview",
    trigger: PreviewStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const { taskId, worktree = "" } = findTask(await ctx.fold(tasks), payload.taskId);
      const exit = await run(ctx, worktree, async (runId) => {
        await ctx.emit(PreviewRunStarted.create({ taskId, runId }));
        return workshop.preview;
      });
      await ctx.emit(PreviewExited.create({ taskId, ...exit }));
    },
  });
