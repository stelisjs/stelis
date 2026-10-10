import type { z } from "zod";
import type { RunStatus } from "./run-board.js";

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

export class UnknownRun extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Unknown run "${runId}".`);
    this.name = "UnknownRun";
    this.runId = runId;
  }
}

export class UnregisteredRunType extends Error {
  readonly runType: string;

  constructor(runType: string) {
    super(`Run type "${runType}" is not registered.`);
    this.name = "UnregisteredRunType";
    this.runType = runType;
  }
}

export class RunAlreadyTerminal extends Error {
  readonly runId: string;
  readonly status: RunStatus;

  constructor(runId: string, status: RunStatus) {
    super(`Run "${runId}" is already ${status}.`);
    this.name = "RunAlreadyTerminal";
    this.runId = runId;
    this.status = status;
  }
}

export class CompletionValidationError extends Error {
  readonly runId: string;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(runId: string, issues: readonly z.core.$ZodIssue[]) {
    super(`Completion data for run "${runId}" is invalid.`);
    this.name = "CompletionValidationError";
    this.runId = runId;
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

export class NotAChatSession extends Error {
  readonly chatId: string;
  readonly runId: string;

  constructor(chatId: string, runId: string) {
    super(`Run "${runId}" is not a session of chat "${chatId}".`);
    this.name = "NotAChatSession";
    this.chatId = chatId;
    this.runId = runId;
  }
}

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
