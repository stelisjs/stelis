import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import {
  RebaseAborted,
  RebaseRunStarted,
  RebaseStarted,
  ResolutionStarted,
  ResolverRunStarted,
  TaskRebased,
  TurnEnded,
} from "../events/events.ts";
import { findTask, openClaude, tasks } from "../events/projection.ts";
import { isAncestor, rebaseInProgress, rebaseTarget, revParse } from "../git/git.ts";
import { claude, claudeFlags, resolvePrompt, type Workshop } from "../workshop.ts";

export const rebaseCommand = (workshop: Workshop, onto: string) =>
  sh`node ${join(workshop.root, "scripts/rebase.ts")} ${onto}`;

async function outcome(taskId: string, worktree: string, onto: string) {
  const target = await rebaseTarget(worktree, onto);
  const base = await revParse(worktree, target);
  const sha = await revParse(worktree, "HEAD");
  return (await isAncestor(worktree, base, sha))
    ? TaskRebased.create({ taskId, onto: target, base, sha, rebasedAt: new Date().toISOString() })
    : RebaseAborted.create({
        taskId,
        reason: `The rebase was aborted; the branch is not on ${target}.`,
      });
}

export const rebase = (workshop: Workshop) =>
  defineWorkflow({
    name: "rebase",
    trigger: RebaseStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload: { taskId, onto } }, { fold, execute, emit }) => {
      const { worktree = "" } = findTask(await fold(tasks), taskId);
      try {
        await execute({
          cwd: worktree,
          command: async ({ runId }) => {
            await emit(RebaseRunStarted.create({ taskId, runId }));
            return rebaseCommand(workshop, onto);
          },
        });
      } catch (error) {
        if (!(await rebaseInProgress(worktree))) throw error;
        await emit(ResolutionStarted.create({ taskId, startedAt: new Date().toISOString() }));
        return;
      }
      await emit(await outcome(taskId, worktree, onto));
    },
  });

export const resolve = (workshop: Workshop) =>
  defineWorkflow({
    name: "resolve",
    trigger: ResolutionStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      const { taskId, worktree = "", prompt, claude: options = {} } = task;
      const onto = await rebaseTarget(worktree, task.rebase?.onto ?? workshop.mainBranch);
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(ResolverRunStarted.create({ taskId, runId, sessionId: runId }));
          return claude(
            workshop.url,
            ...claudeFlags(options),
            "--session-id",
            runId,
            resolvePrompt(prompt, onto),
          );
        },
      });
    },
  });

export const resolved = defineWorkflow({
  name: "resolved",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit, runs }) => {
    const task = Object.values((await fold(tasks)).tasks).find(
      (task) =>
        task.status === "resolving" && task.rebase?.resolver?.sessionId === payload.sessionId,
    );
    if (!task?.worktree || !task.rebase || (await rebaseInProgress(task.worktree))) return;
    await emit(await outcome(task.taskId, task.worktree, task.rebase.onto));
    const runId = openClaude(task.rebase.resolver);
    if (runId) await runs.fail(runId, { reason: "The rebase is over." });
  },
});
