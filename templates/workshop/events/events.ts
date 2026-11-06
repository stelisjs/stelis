import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { Repository } from "./schema.ts";

export const TaskCreated = event(
  "TaskCreated",
  z.object({ taskId: z.string(), createdAt: z.iso.datetime() }),
);

export const TaskWritten = event(
  "TaskWritten",
  z.object({
    taskId: z.string(),
    prompt: z.string(),
    title: z.string(),
    writtenAt: z.iso.datetime(),
  }),
);

export const ImplementationStarted = event(
  "ImplementationStarted",
  z.object({
    taskId: z.string(),
    prompt: z.string(),
    title: z.string(),
    branch: z.string(),
    worktree: z.string(),
    base: z.string(),
    startedAt: z.iso.datetime(),
  }),
);

export const ImplementationReopened = event(
  "ImplementationReopened",
  z.object({ taskId: z.string(), newSession: z.boolean(), reopenedAt: z.iso.datetime() }),
);

export const ImplementationRunStarted = event(
  "ImplementationRunStarted",
  z.object({ taskId: z.string(), runId: z.string(), sessionId: z.string() }),
);

export const ImplementationExited = event(
  "ImplementationExited",
  z.object({
    taskId: z.string(),
    finished: z.boolean(),
    exitCode: z.number().int().optional(),
    reason: z.string().optional(),
  }),
);

export const PreviewStarted = event(
  "PreviewStarted",
  z.object({ taskId: z.string(), startedAt: z.iso.datetime() }),
);

export const PreviewRunStarted = event(
  "PreviewRunStarted",
  z.object({ taskId: z.string(), runId: z.string() }),
);

export const PreviewExited = event(
  "PreviewExited",
  z.object({
    taskId: z.string(),
    finished: z.boolean(),
    exitCode: z.number().int().optional(),
    reason: z.string().optional(),
  }),
);

export const CommitStarted = event(
  "CommitStarted",
  z.object({ taskId: z.string(), startedAt: z.iso.datetime() }),
);

export const CommitRunStarted = event(
  "CommitRunStarted",
  z.object({ taskId: z.string(), runId: z.string(), sessionId: z.string() }),
);

export const CommitExited = event(
  "CommitExited",
  z.object({
    taskId: z.string(),
    finished: z.boolean(),
    exitCode: z.number().int().optional(),
    reason: z.string().optional(),
  }),
);

export const TaskCommitted = event(
  "TaskCommitted",
  z.object({ taskId: z.string(), sha: z.string(), committedAt: z.iso.datetime() }),
);

export const TaskMerged = event(
  "TaskMerged",
  z.object({ taskId: z.string(), sha: z.string(), mergedAt: z.iso.datetime() }),
);

export const MergeFailed = event(
  "MergeFailed",
  z.object({ taskId: z.string(), reason: z.string() }),
);

export const TaskDeleted = event(
  "TaskDeleted",
  z.object({ taskId: z.string(), deletedAt: z.iso.datetime() }),
);

export const RepositoryRead = uiEvent("RepositoryRead", Repository);
export const TaskSelected = uiEvent("TaskSelected", z.object({ taskId: z.string() }));
export const TaskViewClosed = uiEvent("TaskViewClosed", z.object({}));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));
