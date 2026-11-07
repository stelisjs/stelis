import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import { ClaudeOptions, Repository } from "../events/schema.ts";

const TaskId = z.object({ taskId: z.string() });

const From = z.object({ parent: z.string().optional(), base: z.string().optional() });

export const CreateTask = command("CreateTask", TaskId.extend(From.shape));

export const WriteTask = command("WriteTask", z.object({ taskId: z.string(), prompt: z.string() }));

export const ImplementTask = command(
  "ImplementTask",
  z.object({
    taskId: z.string(),
    prompt: z.string().trim().min(1),
    claude: ClaudeOptions.default({}),
  }),
);

export const ReopenImplementation = command(
  "ReopenImplementation",
  z.object({ taskId: z.string(), newSession: z.boolean() }),
);

export const ReopenWithPrompt = command(
  "ReopenWithPrompt",
  z.object({
    taskId: z.string(),
    stage: z.enum(["implementer"]),
    prompt: z.string().trim().min(1),
  }),
);

export const PreviewTask = command("PreviewTask", TaskId);

export const RebaseTask = command("RebaseTask", TaskId);

export const ResolveConflict = command("ResolveConflict", TaskId);

export const AbortRebase = command("AbortRebase", TaskId);

export const CommitTask = command("CommitTask", TaskId);

export const MergeTask = command("MergeTask", TaskId);

export const EndTurn = command(
  "EndTurn",
  z.object({ session_id: z.string(), last_assistant_message: z.string().optional() }),
);

export const DeleteTask = command("DeleteTask", TaskId);

export const ReadRepository = query("ReadRepository", z.object({}), { result: Repository });

export const NewTask = uiCommand("NewTask", From);
export const SelectTask = uiCommand("SelectTask", TaskId);
export const CloseTaskView = uiCommand("CloseTaskView", z.object({}));
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const DismissError = uiCommand("DismissError", z.object({}));
