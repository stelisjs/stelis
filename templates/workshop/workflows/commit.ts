import { defineWorkflow } from "stelisjs";
import { ReopenWithPrompt } from "../commands/commands.ts";
import {
  CommitRejected,
  CommitRunStarted,
  CommitStarted,
  TaskCommitted,
  TurnEnded,
  WipCommitted,
} from "../events/events.ts";
import { findTask, openClaude, tasks } from "../events/projection.ts";
import { commitWip, isClean, revParse, stageSince } from "../git/git.ts";
import {
  claude,
  claudeFlags,
  commitPrompt,
  rejectedCommitPrompt,
  type Workshop,
} from "../workshop.ts";

export const wip = defineWorkflow({
  name: "wip",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit }) => {
    const task = Object.values((await fold(tasks)).tasks).find(
      (task) =>
        task.status === "implemented" &&
        task.sessionId === payload.sessionId &&
        openClaude(task) !== undefined,
    );
    if (!task?.worktree) return;
    const { taskId, worktree } = task;
    if (!(await isClean(worktree))) {
      const sha = await commitWip(worktree);
      await emit(WipCommitted.create({ taskId, sha, committedAt: new Date().toISOString() }));
    }
    if (task.commit?.rejected)
      await emit(CommitStarted.create({ taskId, startedAt: new Date().toISOString() }));
  },
});

export const commit = (workshop: Workshop) =>
  defineWorkflow({
    name: "commit",
    trigger: CommitStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      const { taskId, worktree = "", base = "", prompt, claude: options = {} } = task;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await stageSince(worktree, base);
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

export const committed = defineWorkflow({
  name: "committed",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit, send, runs }) => {
    const task = Object.values((await fold(tasks)).tasks).find(
      (task) => task.status === "committing" && task.commit?.sessionId === payload.sessionId,
    );
    const runId = openClaude(task?.commit);
    if (!task?.worktree || !runId) return;
    const { taskId, worktree } = task;
    if (await isClean(worktree)) {
      const sha = await revParse(worktree, "HEAD");
      await emit(TaskCommitted.create({ taskId, sha, committedAt: new Date().toISOString() }));
      await runs.fail(runId, { reason: "The work is committed." });
      return;
    }
    const output =
      payload.message ?? "Claude ended its turn with uncommitted changes in the worktree.";
    await runs.fail(runId, { reason: "The commit failed." });
    await emit(CommitRejected.create({ taskId, output }));
    await send(
      ReopenWithPrompt.create({
        taskId,
        stage: "implementer",
        prompt: rejectedCommitPrompt(output),
      }),
      { await: true },
    );
  },
});
