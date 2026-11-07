import { defineWorkflow } from "stelisjs";
import {
  CommitRunStarted,
  CommitStarted,
  MergeFailed,
  TaskCommitted,
  TaskMerged,
  TurnEnded,
} from "../events/events.ts";
import { openClaude, findTask, mergesInto, tasks } from "../events/projection.ts";
import { isClean, mergeBranch, revParse } from "../git/git.ts";
import { claude, claudeFlags, commitPrompt, type Workshop } from "../workshop.ts";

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
    handler: async ({ payload }, { fold, execute, emit, runs }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      const { taskId, worktree = "", branch = "", base = "", prompt, claude: options = {} } = task;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(CommitRunStarted.create({ taskId, runId, sessionId: runId }));
          return claude(
            workshop.url,
            ...claudeFlags(options),
            "--session-id",
            runId,
            commitPrompt(prompt, workshop.mainBranch),
          );
        },
        endOn: (entry, step) => TurnEnded.is(entry) && entry.payload.sessionId === step.runId,
      });
      try {
        const sha = await committed(worktree, branch, base);
        await emit(TaskCommitted.create({ taskId, sha, committedAt: new Date().toISOString() }));
        const into = mergesInto(await fold(tasks), task) ?? {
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
      const runId = openClaude(findTask(await fold(tasks), taskId));
      if (runId) await runs.fail(runId, { reason: "The task is merged." });
    },
  });
