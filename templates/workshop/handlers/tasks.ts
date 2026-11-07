import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import {
  AbortRebase,
  CommitTask,
  CreateTask,
  DeleteTask,
  EndTurn,
  ImplementTask,
  MergeTask,
  PreviewTask,
  ReadRepository,
  RebaseTask,
  ReopenImplementation,
  ReopenWithPrompt,
  ResolveConflict,
  WriteTask,
} from "../commands/commands.ts";
import {
  CommitStarted,
  ImplementationReopened,
  ImplementationStarted,
  MergeFailed,
  PreviewStarted,
  RebaseAborted,
  RebaseStarted,
  ResolutionStarted,
  TaskCreated,
  TaskDeleted,
  TaskMerged,
  TaskWritten,
  TurnEnded,
} from "../events/events.ts";
import {
  findTask,
  mergesInto,
  openClaude,
  runsOf,
  subtasksOf,
  tasks,
  type Task,
} from "../events/projection.ts";
import {
  addWorktree,
  deleteBranch,
  git,
  isClean,
  log,
  mergeBranch,
  rebaseInProgress,
  removeWorktree,
  revParse,
  wipCommits,
  worktrees,
} from "../git/git.ts";
import { slugOf, titleOf, type Workshop } from "../workshop.ts";

export const createTask = defineHandler({
  trigger: CreateTask,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(tasks);
    if (state.tasks[payload.taskId]) throw new Error("The task already exists.");
    if (payload.parent) {
      const parent = findTask(state, payload.parent);
      if (!parent.branch) throw new Error("The parent task has no branch yet.");
      if (parent.status === "merged")
        throw new Error("The parent task is merged; branch off its commit instead.");
    }
    await emit(TaskCreated.create({ ...payload, createdAt: new Date().toISOString() }));
  },
});

export const writeTask = defineHandler({
  trigger: WriteTask,
  handler: async ({ payload }, { fold, emit }) => {
    const task = findTask(await fold(tasks), payload.taskId);
    if (task.status !== "new") throw new Error("The task is already being implemented.");
    await emit(
      TaskWritten.create({
        taskId: task.taskId,
        prompt: payload.prompt,
        title: titleOf(payload.prompt),
        writtenAt: new Date().toISOString(),
      }),
    );
  },
});

export const implementTask = (workshop: Workshop) =>
  defineHandler({
    trigger: ImplementTask,
    handler: async ({ payload }, { fold, emit }) => {
      const state = await fold(tasks);
      const task = findTask(state, payload.taskId);
      if (task.status !== "new") throw new Error("The task is already being implemented.");
      const title = titleOf(payload.prompt);
      const slug = slugOf(task.taskId, title);
      const branch = `task/${slug}`;
      const worktree = join(workshop.worktreeRoot, slug);
      const parent = task.parent ? findTask(state, task.parent) : undefined;
      const from = parent?.branch ?? task.base ?? workshop.mainBranch;
      await addWorktree(workshop.target, worktree, branch, from);
      await emit(
        ImplementationStarted.create({
          taskId: task.taskId,
          prompt: payload.prompt,
          title,
          branch,
          worktree,
          base: await revParse(workshop.target, from),
          claude: payload.claude,
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

function withWorktree(task: Task): Task {
  if (!task.worktree) throw new Error("The task has no worktree yet.");
  if (!existsSync(task.worktree)) throw new Error(`The worktree ${task.worktree} is gone.`);
  return task;
}

function implemented(task: Task): Task {
  if (task.status !== "implemented") throw new Error("The task is not implemented yet.");
  return withWorktree(task);
}

export const reopenImplementation = defineHandler({
  trigger: ReopenImplementation,
  handler: async ({ payload }, { fold, emit }) => {
    const task = implemented(findTask(await fold(tasks), payload.taskId));
    if (openClaude(task)) throw new Error("Claude is still open.");
    await emit(
      ImplementationReopened.create({
        taskId: task.taskId,
        newSession: payload.newSession,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

function implementing(task: Task): Task {
  if (task.status !== "implementing" && task.status !== "implemented")
    throw new Error("The task is not being implemented.");
  if (!task.sessionId) throw new Error("The implementer has not started yet.");
  return withWorktree(task);
}

export const reopenWithPrompt = defineHandler({
  trigger: ReopenWithPrompt,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const task = implementing(findTask(await fold(tasks), payload.taskId));
    const open = openClaude(task);
    if (open) await runs.fail(open, { reason: "Claude was reopened with a new prompt." });
    await emit(
      ImplementationReopened.create({
        taskId: task.taskId,
        newSession: false,
        prompt: payload.prompt,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

export const previewTask = defineHandler({
  trigger: PreviewTask,
  handler: async ({ payload }, { fold, emit }) => {
    const task = withWorktree(findTask(await fold(tasks), payload.taskId));
    await emit(PreviewStarted.create({ taskId: task.taskId, startedAt: new Date().toISOString() }));
  },
});

export const rebaseTask = (workshop: Workshop) =>
  defineHandler({
    trigger: RebaseTask,
    handler: async ({ payload }, { fold, emit }) => {
      const state = await fold(tasks);
      const task = implemented(findTask(state, payload.taskId));
      await emit(
        RebaseStarted.create({
          taskId: task.taskId,
          onto: mergesInto(state, task)?.branch ?? workshop.mainBranch,
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

function resolving(task: Task): Task {
  if (task.status !== "resolving") throw new Error("The task has no rebase stopped on conflicts.");
  return task;
}

export const resolveConflict = defineHandler({
  trigger: ResolveConflict,
  handler: async ({ payload }, { fold, emit }) => {
    const task = resolving(findTask(await fold(tasks), payload.taskId));
    if (openClaude(task.rebase?.resolver)) throw new Error("The resolver's Claude is still open.");
    await emit(
      ResolutionStarted.create({ taskId: task.taskId, startedAt: new Date().toISOString() }),
    );
  },
});

export const abortRebase = defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const task = resolving(findTask(await fold(tasks), payload.taskId));
    const reason = "The rebase was aborted.";
    const resolver = openClaude(task.rebase?.resolver);
    if (resolver) await runs.fail(resolver, { reason });
    if (task.worktree && (await rebaseInProgress(task.worktree)))
      await git(task.worktree, ["rebase", "--abort"]);
    await emit(RebaseAborted.create({ taskId: task.taskId, reason }));
  },
});

export const endTurn = defineHandler({
  trigger: EndTurn,
  handler: async ({ payload }, { emit }) => {
    await emit(
      TurnEnded.create({ sessionId: payload.session_id, message: payload.last_assistant_message }),
    );
  },
});

export const commitTask = defineHandler({
  trigger: CommitTask,
  handler: async ({ payload }, { fold, emit }) => {
    const task = implemented(findTask(await fold(tasks), payload.taskId));
    const { worktree = "", base = "" } = task;
    if ((await isClean(worktree)) && (await revParse(worktree, "HEAD")) === base)
      throw new Error("There is nothing to commit.");
    await emit(CommitStarted.create({ taskId: task.taskId, startedAt: new Date().toISOString() }));
  },
});

async function mergeable(task: Task): Promise<string> {
  const { worktree = "", branch, base = "" } = task;
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  const head = await revParse(worktree, "HEAD");
  if (head === base) throw new Error(`Nothing was committed on ${branch}.`);
  if (await wipCommits(worktree, base))
    throw new Error(`${branch} still has wip commits; commit the task first.`);
  return head;
}

export const mergeTask = (workshop: Workshop) =>
  defineHandler({
    trigger: MergeTask,
    handler: async ({ payload }, { fold, emit, runs }) => {
      const state = await fold(tasks);
      const task = implemented(findTask(state, payload.taskId));
      const { taskId, branch = "" } = task;
      const into = mergesInto(state, task) ?? {
        branch: workshop.mainBranch,
        checkout: workshop.target,
      };
      try {
        const head = await mergeable(task);
        const sha = await mergeBranch(into.checkout, into.branch, branch);
        await emit(TaskMerged.create({ taskId, head, sha, mergedAt: new Date().toISOString() }));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await emit(MergeFailed.create({ taskId, reason }));
        return;
      }
      const open = openClaude(task);
      if (open) await runs.fail(open, { reason: "The task is merged." });
    },
  });

export const deleteTask = (workshop: Workshop) =>
  defineHandler({
    trigger: DeleteTask,
    handler: async ({ payload }, { fold, emit, runs }) => {
      const state = await fold(tasks);
      const task = findTask(state, payload.taskId);
      if (subtasksOf(state, task.taskId).length) throw new Error("Delete its subtasks first.");
      for (const runId of runsOf(task)) await runs.fail(runId, { reason: "The task was deleted." });
      if (task.worktree) await removeWorktree(workshop.target, task.worktree);
      if (task.branch) await deleteBranch(workshop.target, task.branch);
      await emit(TaskDeleted.create({ taskId: task.taskId, deletedAt: new Date().toISOString() }));
    },
  });

export const readRepository = (workshop: Workshop) =>
  defineHandler({
    trigger: ReadRepository,
    handler: async () => ({
      path: workshop.target,
      mainBranch: workshop.mainBranch,
      preview: workshop.preview,
      worktrees: await worktrees(workshop.target),
      commits: await log(workshop.target, workshop.mainBranch, 40),
    }),
  });
