// The errors the services throw. Typed rather than stringly so the HTTP layer can
// map each to a status and a code without parsing messages.

import type { z } from "zod";
import type { TaskStatus } from "./task-board.js";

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
// `stelis.TaskCompletionRejected` is emitted before this is thrown.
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

export class UnknownBot extends Error {
  readonly bot: string;

  constructor(bot: string) {
    super(`Unknown bot "${bot}".`);
    this.name = "UnknownBot";
    this.bot = bot;
  }
}

export class ChatNotReady extends Error {
  constructor() {
    super("Bot sessions are still starting; send the message again in a moment.");
    this.name = "ChatNotReady";
  }
}

export class UnknownChat extends Error {
  readonly chatId: string;

  constructor(chatId: string) {
    super(`Unknown chat "${chatId}".`);
    this.name = "UnknownChat";
    this.chatId = chatId;
  }
}

export class UnknownWorkflow extends Error {
  readonly workflowId: string;

  constructor(workflowId: string) {
    super(`Unknown workflow instance "${workflowId}".`);
    this.name = "UnknownWorkflow";
    this.workflowId = workflowId;
  }
}

// The task id a session named is not a session of this chat.
export class NotAChatSession extends Error {
  readonly chatId: string;
  readonly taskId: string;

  constructor(chatId: string, taskId: string) {
    super(`Task "${taskId}" is not a session of chat "${chatId}".`);
    this.name = "NotAChatSession";
    this.chatId = chatId;
    this.taskId = taskId;
  }
}

// A tool the bot's `mcpTools` list does not hold.
export class UnknownTool extends Error {
  readonly bot: string;
  readonly tool: string;

  constructor(bot: string, tool: string) {
    super(`Bot "${bot}" has no tool "${tool}".`);
    this.name = "UnknownTool";
    this.bot = bot;
    this.tool = tool;
  }
}

// Tool input its command schema rejected. Carries the zod issues for the session
// to correct.
export class ToolInputError extends Error {
  readonly tool: string;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(tool: string, issues: readonly z.core.$ZodIssue[]) {
    super(`Input for tool "${tool}" is invalid.`);
    this.name = "ToolInputError";
    this.tool = tool;
    this.issues = issues;
  }
}
