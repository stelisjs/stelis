import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { ClaudeOptions, Repository } from "./schema.ts";

export const TaskCreated = event(
  "TaskCreated",
  z.object({
    taskId: z.string(),
    parent: z.string().optional(),
    base: z.string().optional(),
    createdAt: z.iso.datetime(),
  }),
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
    claude: ClaudeOptions,
    startedAt: z.iso.datetime(),
  }),
);

export const ImplementationReopened = event(
  "ImplementationReopened",
  z.object({
    taskId: z.string(),
    newSession: z.boolean(),
    prompt: z.string().optional(),
    reopenedAt: z.iso.datetime(),
  }),
);

export const ImplementationRunStarted = event(
  "ImplementationRunStarted",
  z.object({ taskId: z.string(), runId: z.string(), sessionId: z.string() }),
);

export const PreviewStarted = event(
  "PreviewStarted",
  z.object({ taskId: z.string(), startedAt: z.iso.datetime() }),
);

export const PreviewRunStarted = event(
  "PreviewRunStarted",
  z.object({ taskId: z.string(), runId: z.string() }),
);

export const RebaseStarted = event(
  "RebaseStarted",
  z.object({ taskId: z.string(), onto: z.string(), startedAt: z.iso.datetime() }),
);

export const RebaseRunStarted = event(
  "RebaseRunStarted",
  z.object({ taskId: z.string(), runId: z.string() }),
);

export const ResolutionStarted = event(
  "ResolutionStarted",
  z.object({ taskId: z.string(), startedAt: z.iso.datetime() }),
);

export const ResolverRunStarted = event(
  "ResolverRunStarted",
  z.object({ taskId: z.string(), runId: z.string(), sessionId: z.string() }),
);

export const TaskRebased = event(
  "TaskRebased",
  z.object({
    taskId: z.string(),
    onto: z.string(),
    base: z.string(),
    sha: z.string(),
    rebasedAt: z.iso.datetime(),
  }),
);

export const RebaseAborted = event(
  "RebaseAborted",
  z.object({ taskId: z.string(), reason: z.string() }),
);

export const CommitStarted = event(
  "CommitStarted",
  z.object({ taskId: z.string(), startedAt: z.iso.datetime() }),
);

export const CommitRunStarted = event(
  "CommitRunStarted",
  z.object({ taskId: z.string(), runId: z.string(), sessionId: z.string() }),
);

export const TaskCommitted = event(
  "TaskCommitted",
  z.object({ taskId: z.string(), sha: z.string(), committedAt: z.iso.datetime() }),
);

export const CommitRejected = event(
  "CommitRejected",
  z.object({ taskId: z.string(), output: z.string() }),
);

export const MergeStarted = event(
  "MergeStarted",
  z.object({
    taskId: z.string(),
    into: z.string(),
    checkout: z.string(),
    startedAt: z.iso.datetime(),
  }),
);

export const MergeRunStarted = event(
  "MergeRunStarted",
  z.object({ taskId: z.string(), runId: z.string() }),
);

export const TaskMerged = event(
  "TaskMerged",
  z.object({ taskId: z.string(), head: z.string(), sha: z.string(), mergedAt: z.iso.datetime() }),
);

export const MergeFailed = event(
  "MergeFailed",
  z.object({ taskId: z.string(), reason: z.string() }),
);

export const TurnEnded = event(
  "TurnEnded",
  z.object({ sessionId: z.string(), message: z.string().optional() }),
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
