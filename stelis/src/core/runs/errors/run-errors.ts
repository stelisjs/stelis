import type { z } from "zod";
import type { RunStatus } from "../projections/run-fold.js";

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

export class CommandNotRunning extends Error {
  readonly runId: string;
  readonly commandId: string;

  constructor(runId: string, commandId: string) {
    super(
      `Run "${runId}" cannot be completed: command "${commandId}", whose handler started it, is no longer running.`,
    );
    this.name = "CommandNotRunning";
    this.runId = runId;
    this.commandId = commandId;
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

export class UnknownProcessManager extends Error {
  readonly processManagerId: string;

  constructor(processManagerId: string) {
    super(`Unknown process manager instance "${processManagerId}".`);
    this.name = "UnknownProcessManager";
    this.processManagerId = processManagerId;
  }
}

export class StepCancelled extends Error {
  readonly runId: string;
  readonly data: { reason: string };

  constructor(runId: string, data: { reason: string }) {
    super(`Step ${runId} did not finish: ${data.reason}`);
    this.name = "StepCancelled";
    this.runId = runId;
    this.data = data;
  }
}

export class CronParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CronParseError";
  }
}
