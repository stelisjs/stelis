// The errors the services throw. Typed rather than stringly so the HTTP layer can
// map each to a status and a code without parsing messages.

import type { z } from "zod";
import type { TaskStatus } from "../tasks/task-board.js";

// An error carrying the status the HTTP layer should report. Anything else a
// handler throws is a 500.
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class NoPendingTask extends Error {
  readonly taskId?: string;

  constructor(taskId?: string) {
    super(
      taskId === undefined
        ? "No pending task matches the claim."
        : `Task "${taskId}" is not available to claim.`,
    );
    this.name = "NoPendingTask";
    this.taskId = taskId;
  }
}

export class UnknownTask extends Error {
  readonly taskId: string;

  constructor(taskId: string) {
    super(`Unknown task "${taskId}".`);
    this.name = "UnknownTask";
    this.taskId = taskId;
  }
}

export class UnregisteredTaskType extends Error {
  readonly taskType: string;

  constructor(taskType: string) {
    super(`Task type "${taskType}" is not registered.`);
    this.name = "UnregisteredTaskType";
    this.taskType = taskType;
  }
}

export class TaskAlreadyTerminal extends Error {
  readonly taskId: string;
  readonly status: TaskStatus;

  constructor(taskId: string, status: TaskStatus) {
    super(`Task "${taskId}" is already ${status}.`);
    this.name = "TaskAlreadyTerminal";
    this.taskId = taskId;
    this.status = status;
  }
}

export class PromptRenderError extends Error {
  readonly taskType: string;

  constructor(taskType: string, cause: unknown) {
    super(
      `The \`prompt\` of task type "${taskType}" threw: ` +
        `${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = "PromptRenderError";
    this.taskType = taskType;
  }
}

// Completion data failed its outcome schema. Carries the zod issues; a matching
// `orchid.TaskCompletionRejected` is emitted before this is thrown.
export class CompletionValidationError extends Error {
  readonly taskId: string;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(taskId: string, issues: readonly z.core.$ZodIssue[]) {
    super(`Completion data for task "${taskId}" is invalid.`);
    this.name = "CompletionValidationError";
    this.taskId = taskId;
    this.issues = issues;
  }
}
