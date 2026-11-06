import { defineWorkflow } from "stelisjs";
import {
  CommitRunStarted,
  CommitStarted,
  MergeFailed,
  TaskCommitted,
  TaskMerged,
  TurnEnded,
} from "../events/events.ts";
import { findTask, mergesInto, openClaude, tasks, type Task } from "../events/projection.ts";
import { isClean, mergeBranch, revParse } from "../git/git.ts";
import { claude, claudeFlags, commitPrompt, type Workshop } from "../workshop.ts";

export const commit = (workshop: Workshop) =>
  defineWorkflow({
    name: "commit",
    trigger: CommitStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      const { taskId, worktree = "", prompt, claude: options = {} } = task;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(CommitRunStarted.create({ taskId, runId, sessionId: runId }));
          return claude(
            workshop.url,
            ...claudeFlags({ ...options, model: "sonnet" }),
            "--session-id",
            runId,
            commitPrompt(prompt, workshop.mainBranch),
          );
        },
      });
    },
  });

async function committed(task: Task): Promise<string> {
  const { worktree = "", branch, base } = task;
  if (!(await isClean(worktree))) throw new Error(`${worktree} still has uncommitted changes.`);
  const sha = await revParse(worktree, "HEAD");
  if (sha === base) throw new Error(`Nothing was committed on ${branch}.`);
  return sha;
}

export const merge = (workshop: Workshop) =>
  defineWorkflow({
    name: "merge",
    trigger: TurnEnded,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, emit, runs }) => {
      const state = await fold(tasks);
      const task = Object.values(state.tasks).find(
        (task) => task.status === "merging" && task.commit?.sessionId === payload.sessionId,
      );
      if (!task) return;
      const { taskId, branch = "" } = task;
      try {
        const sha = await committed(task);
        await emit(TaskCommitted.create({ taskId, sha, committedAt: new Date().toISOString() }));
        const into = mergesInto(state, task) ?? {
          branch: workshop.mainBranch,
          checkout: workshop.target,
        };
        const merged = await mergeBranch(into.checkout, into.branch, branch);
        await emit(TaskMerged.create({ taskId, sha: merged, mergedAt: new Date().toISOString() }));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await emit(MergeFailed.create({ taskId, reason }));
        return;
      }
      const after = findTask(await fold(tasks), taskId);
      for (const runId of [openClaude(after), openClaude(after.commit)])
        if (runId) await runs.fail(runId, { reason: "The task is merged." });
    },
  });
