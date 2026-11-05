import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import {
  CreateTask,
  ImplementTask,
  ReadRepository,
  ReopenImplementation,
} from "../commands/commands.ts";
import { ImplementationReopened, ImplementationStarted, TaskCreated } from "../events/events.ts";
import { findTask, tasks } from "../events/projection.ts";
import { addWorktree, log, revParse } from "../git/git.ts";
import { slugOf, titleOf, type Workshop } from "../workshop.ts";

export const createTask = defineHandler({
  trigger: CreateTask,
  handler: async ({ payload }, { fold, emit }) => {
    if ((await fold(tasks)).tasks[payload.taskId]) throw new Error("The task already exists.");
    await emit(TaskCreated.create({ ...payload, createdAt: new Date().toISOString() }));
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

export const reopenImplementation = defineHandler({
  trigger: ReopenImplementation,
  handler: async ({ payload }, { fold, emit }) => {
    const task = findTask(await fold(tasks), payload.taskId);
    if (task.status !== "done") throw new Error("The task is not finished.");
    if (!task.worktree || !existsSync(task.worktree))
      throw new Error("The task's worktree is gone.");
    await emit(
      ImplementationReopened.create({
        taskId: task.taskId,
        newSession: payload.newSession,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

export const readRepository = (workshop: Workshop) =>
  defineHandler({
    trigger: ReadRepository,
    handler: async () => ({
      path: workshop.target,
      mainBranch: workshop.mainBranch,
      commits: await log(workshop.target, workshop.mainBranch, 40),
    }),
  });
