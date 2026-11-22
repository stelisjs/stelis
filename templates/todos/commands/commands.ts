import { command, uiCommand } from "stelisjs/events";
import { z } from "zod";
import { Filter } from "../events/schema.ts";

export const AddTodo = command(
  "AddTodo",
  z.object({ text: z.string().trim().min(1) }),
  {
    result: z.object({ todoId: z.uuid() }),
  },
);
export const EditTodo = command(
  "EditTodo",
  z.object({ todoId: z.uuid(), text: z.string().trim().min(1) }),
);
export const CompleteTodo = command(
  "CompleteTodo",
  z.object({ todoId: z.uuid() }),
);
export const ReopenTodo = command("ReopenTodo", z.object({ todoId: z.uuid() }));
export const ArchiveTodo = command(
  "ArchiveTodo",
  z.object({ todoId: z.uuid() }),
);

export const StartEditing = uiCommand(
  "StartEditing",
  z.object({ todoId: z.uuid() }),
);
export const CancelEditing = uiCommand("CancelEditing", z.object({}));
export const ChangeFilter = uiCommand(
  "ChangeFilter",
  z.object({ filter: Filter }),
);
export const DismissError = uiCommand("DismissError", z.object({}));
