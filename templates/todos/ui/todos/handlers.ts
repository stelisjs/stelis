import { defineUiHandler } from "stelisjs/events";
import {
  CancelEditing,
  ChangeFilter,
  DismissError,
  StartEditing,
} from "../../commands/commands.ts";
import {
  EditingCancelled,
  EditingStarted,
  ErrorDismissed,
  FilterChanged,
} from "../../events/events.ts";

export const startEditing = defineUiHandler({
  trigger: StartEditing,
  handler: async ({ payload }, { emit }) => {
    await emit(EditingStarted.create({ todoId: payload.todoId }));
  },
});

export const cancelEditing = defineUiHandler({
  trigger: CancelEditing,
  handler: async (_, { emit }) => {
    await emit(EditingCancelled.create({}));
  },
});

export const changeFilter = defineUiHandler({
  trigger: ChangeFilter,
  handler: async ({ payload }, { emit }) => {
    await emit(FilterChanged.create({ filter: payload.filter }));
  },
});

export const dismissError = defineUiHandler({
  trigger: DismissError,
  handler: async (_, { emit }) => {
    await emit(ErrorDismissed.create({}));
  },
});
