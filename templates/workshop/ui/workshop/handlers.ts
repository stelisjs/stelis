import { defineUiHandler } from "stelisjs/events";
import {
  CloseTaskView,
  CreateTask,
  DismissError,
  LoadRepository,
  NewTask,
  ReadRepository,
  SelectTask,
} from "../../commands/commands.ts";
import {
  ErrorDismissed,
  RepositoryRead,
  TaskSelected,
  TaskViewClosed,
} from "../../events/events.ts";

export const newTask = defineUiHandler({
  trigger: NewTask,
  handler: async ({ payload }, { emit, send }) => {
    const taskId = crypto.randomUUID();
    await send(CreateTask.create({ taskId, ...payload }), { await: true });
    await emit(TaskSelected.create({ taskId }));
  },
});

export const selectTask = defineUiHandler({
  trigger: SelectTask,
  handler: async ({ payload }, { emit }) => {
    await emit(TaskSelected.create(payload));
  },
});

export const closeTaskView = defineUiHandler({
  trigger: CloseTaskView,
  handler: async (_, { emit }) => {
    await emit(TaskViewClosed.create({}));
  },
});

export const loadRepository = defineUiHandler({
  trigger: LoadRepository,
  handler: async (_, { emit, query }) => {
    await emit(RepositoryRead.create(await query(ReadRepository.create({}))));
  },
});

export const dismissError = defineUiHandler({
  trigger: DismissError,
  handler: async (_, { emit }) => {
    await emit(ErrorDismissed.create({}));
  },
});
