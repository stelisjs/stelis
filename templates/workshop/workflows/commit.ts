import { defineWorkflow } from "stelisjs";
import {
  CommitExited,
  CommitRunStarted,
  CommitStarted,
  MergeFailed,
  TaskCommitted,
  TaskMerged,
} from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import { isClean, mergeBranch, revParse } from "../git/git.ts";
import type { Workshop } from "../workshop.ts";
import { runClaude } from "./implement.ts";

async function committed(worktree: string, branch: string, base: string): Promise<string> {
  if (!(await isClean(worktree))) throw new Error(`${worktree} still has uncommitted changes.`);
  const sha = await revParse(worktree, "HEAD");
  if (sha === base) throw new Error(`Nothing was committed on ${branch}.`);
  return sha;
}

export const commit = (workshop: Workshop) =>
  defineWorkflow({
    name: "commit",
    trigger: CommitStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const task = findTask(await ctx.fold(tasks), payload.taskId);
      const { taskId, worktree = "", branch = "", base = "", prompt } = task;
      const { finished } = await runClaude(
        ctx,
        { started: CommitRunStarted, exited: CommitExited },
        taskId,
        worktree,
        (runId) => ({ sessionId: runId, command: workshop.commit(prompt, runId) }),
      );
      if (!finished) return;
      try {
        const sha = await committed(worktree, branch, base);
        await ctx.emit(
          TaskCommitted.create({ taskId, sha, committedAt: new Date().toISOString() }),
        );
        const merged = await mergeBranch(workshop.target, workshop.mainBranch, branch);
        await ctx.emit(
          TaskMerged.create({ taskId, sha: merged, mergedAt: new Date().toISOString() }),
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await ctx.emit(MergeFailed.create({ taskId, reason }));
      }
    },
  });
