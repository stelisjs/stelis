import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { Filter } from "./schema.ts";

export const TodoAdded = event(
  "TodoAdded",
  z.object({ todoId: z.uuid(), text: z.string().trim().min(1) }),
);
export const TodoEdited = event(
  "TodoEdited",
  z.object({ todoId: z.uuid(), text: z.string().trim().min(1) }),
);
export const TodoCompleted = event(
  "TodoCompleted",
  z.object({ todoId: z.uuid() }),
);
export const TodoReopened = event(
  "TodoReopened",
  z.object({ todoId: z.uuid() }),
);
export const TodoArchived = event(
  "TodoArchived",
  z.object({ todoId: z.uuid() }),
);

export const EditingStarted = uiEvent(
  "EditingStarted",
  z.object({ todoId: z.uuid() }),
);
export const EditingCancelled = uiEvent("EditingCancelled", z.object({}));
export const FilterChanged = uiEvent(
  "FilterChanged",
  z.object({ filter: Filter }),
);
export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ reason: z.string() }),
);
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));
