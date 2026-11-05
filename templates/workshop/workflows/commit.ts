import { defineWorkflow } from "stelisjs";
import {
  CommitExited,
  CommitRunStarted,
  CommitStarted,
  MergeFailed,
  TaskMerged,
} from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import { isClean, mergeBranch, revParse } from "../git/git.ts";
import type { Workshop } from "../workshop.ts";
import { runClaude } from "./implement.ts";

async function merge(workshop: Workshop, worktree: string, branch: string, base: string) {
  if (!(await isClean(worktree))) throw new Error(`${worktree} still has uncommitted changes.`);
  if ((await revParse(worktree, "HEAD")) === base)
    throw new Error(`Nothing was committed on ${branch}.`);
  return await mergeBranch(workshop.target, workshop.mainBranch, branch);
}

export const commit = (workshop: Workshop) =>
  defineWorkflow({
    name: "commit",
    trigger: CommitStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const task = findTask(await ctx.fold(tasks), payload.taskId);
      const { taskId, worktree = "", branch = "", base = "", prompt } = task;
      const { exitCode } = await runClaude(
        ctx,
        { started: CommitRunStarted, exited: CommitExited },
        taskId,
        worktree,
        (runId) => ({ sessionId: runId, command: workshop.commit(prompt, runId) }),
      );
      if (exitCode !== 0) return;
      try {
        const sha = await merge(workshop, worktree, branch, base);
        await ctx.emit(TaskMerged.create({ taskId, sha, mergedAt: new Date().toISOString() }));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await ctx.emit(MergeFailed.create({ taskId, reason }));
      }
    },
  });
