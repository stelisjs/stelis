import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import {
  CommitTask,
  CreateTask,
  DeleteTask,
  EndTurn,
  ImplementTask,
  PreviewTask,
  ReadRepository,
  ReopenImplementation,
  WriteTask,
} from "../commands/commands.ts";
import {
  CommitStarted,
  ImplementationReopened,
  ImplementationStarted,
  PreviewStarted,
  TaskCreated,
  TaskDeleted,
  TaskWritten,
} from "../events/events.ts";
import { findTask, tasks, type Task } from "../events/projection.ts";
import { addWorktree, deleteBranch, log, removeWorktree, revParse } from "../git/git.ts";
import { slugOf, titleOf, type Workshop } from "../workshop.ts";

export const createTask = defineHandler({
  trigger: CreateTask,
  handler: async ({ payload }, { fold, emit }) => {
    if ((await fold(tasks)).tasks[payload.taskId]) throw new Error("The task already exists.");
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
      const task = findTask(await fold(tasks), payload.taskId);
      if (task.status !== "new") throw new Error("The task is already being implemented.");
      const title = titleOf(payload.prompt);
      const slug = slugOf(task.taskId, title);
      const branch = `task/${slug}`;
      const worktree = join(workshop.worktreeRoot, slug);
      await addWorktree(workshop.target, worktree, branch, workshop.mainBranch);
      await emit(
        ImplementationStarted.create({
          taskId: task.taskId,
          prompt: payload.prompt,
          title,
          branch,
          worktree,
          base: await revParse(workshop.target, workshop.mainBranch),
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

function implemented(task: Task): Task {
  if (task.status !== "implemented") throw new Error("The task is not implemented yet.");
  if (!task.worktree || !existsSync(task.worktree)) throw new Error("The task's worktree is gone.");
  return task;
}

export const reopenImplementation = defineHandler({
  trigger: ReopenImplementation,
  handler: async ({ payload }, { fold, emit }) => {
    const task = implemented(findTask(await fold(tasks), payload.taskId));
    await emit(
      ImplementationReopened.create({
        taskId: task.taskId,
        newSession: payload.newSession,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

export const previewTask = defineHandler({
  trigger: PreviewTask,
  handler: async ({ payload }, { fold, emit }) => {
    const task = implemented(findTask(await fold(tasks), payload.taskId));
    await emit(PreviewStarted.create({ taskId: task.taskId, startedAt: new Date().toISOString() }));
  },
});

export const commitTask = defineHandler({
  trigger: CommitTask,
  handler: async ({ payload }, { fold, emit }) => {
    const task = implemented(findTask(await fold(tasks), payload.taskId));
    await emit(CommitStarted.create({ taskId: task.taskId, startedAt: new Date().toISOString() }));
  },
});

function runIn(task: Task, sessionId: string): string | undefined {
  if (task.status === "implementing" && task.sessionId === sessionId) return task.runId;
  if (task.status === "committing" && task.commit?.sessionId === sessionId)
    return task.commit.runId;
  return undefined;
}

export const endTurn = defineHandler({
  trigger: EndTurn,
  handler: async ({ payload }, { fold, runs }) => {
    const runId = Object.values((await fold(tasks)).tasks)
      .map((task) => runIn(task, payload.session_id))
      .find(Boolean);
    if (!runId) throw new Error(`No task is running claude session ${payload.session_id}.`);
    await runs.succeed(runId);
  },
});

function runningIn(task: Task): string | undefined {
  switch (task.status) {
    case "implementing":
      return task.runId;
    case "previewing":
      return task.preview?.runId;
    case "committing":
      return task.commit?.runId;
    default:
      return undefined;
  }
}

export const deleteTask = (workshop: Workshop) =>
  defineHandler({
    trigger: DeleteTask,
    handler: async ({ payload }, { fold, emit, runs }) => {
      const task = findTask(await fold(tasks), payload.taskId);
      if (task.status === "merging") throw new Error("The task is still merging.");
      const runId = runningIn(task);
      if (runId) await runs.fail(runId, { reason: "The task was deleted." });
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
      commits: await log(workshop.target, workshop.mainBranch, 40),
    }),
  });
