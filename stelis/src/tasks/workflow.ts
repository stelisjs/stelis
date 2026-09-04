// `defineWorkflow`: an imperative alternative to a pipeline machine. Each
// `execute` in the handler is a Run of the reserved `stelis.workflow.step` task.

import type { z } from "zod";
import type { Envelope, PendingEvent } from "../event-store/event.js";
import type { TriggerDef } from "../event-store/command.js";
import type { BoundTasks } from "./runtime.js";
import type { DispatchMetadata, TaskDef } from "./task.js";
import type { TaskOutcome } from "./task-service.js";

// The origin stamped on everything a workflow instance dispatches or emits.
export const WORKFLOW_ORIGIN_PREFIX = "workflow:";

export function workflowOrigin(name: string): string {
  return `${WORKFLOW_ORIGIN_PREFIX}${name}`;
}

// The only place a dead instance's name survives in the log.
export function workflowNameFromOrigin(origin: string): string | undefined {
  return origin.startsWith(WORKFLOW_ORIGIN_PREFIX)
    ? origin.slice(WORKFLOW_ORIGIN_PREFIX.length)
    : undefined;
}

// One shell string, or a function of the step's minted task id: the id does not
// exist before the dispatch, so a command splicing it in is built after.
export type StepCommand = string | ((step: { taskId: string }) => string);

export type StepResult<Shape extends z.ZodRawShape | undefined> = Shape extends z.ZodRawShape
  ? z.infer<z.ZodObject<Shape>>
  : { exitCode: number };

export interface ExecuteSpec<Shape extends z.ZodRawShape | undefined = undefined> {
  command: StepCommand;
  // Relative to the project root, or absolute.
  cwd?: string;
  // Present: the process reports `stelis success --data` matching this shape, and
  // exiting without reporting fails the step. Absent: the exit code is the outcome.
  result?: Shape;
  // Reopens the finished step for a human (`claude --resume` against the session
  // id `command` assigned), in the step's own terminal and cwd. Held only while
  // the host keeps the finished run: a pruned run, or a restart, loses it.
  reopen?: StepCommand;
}

export type Execute = <Shape extends z.ZodRawShape | undefined = undefined>(
  spec: ExecuteSpec<Shape>,
) => Promise<StepResult<Shape>>;

// What a rejected `await execute(...)` throws; uncaught, it fails the instance.
export class WorkflowStepFailure extends Error {
  readonly taskId: string;
  readonly data: Record<string, unknown>;

  constructor(taskId: string, data: Record<string, unknown>) {
    super(`Workflow step ${taskId} failed${describeFailure(data)}.`);
    this.name = "WorkflowStepFailure";
    this.taskId = taskId;
    this.data = data;
  }
}

function describeFailure(data: Record<string, unknown>): string {
  if (typeof data["reason"] === "string") return `: ${data["reason"]}`;
  if (typeof data["exitCode"] === "number") return ` with exit code ${data["exitCode"]}`;
  return "";
}

// Appends an event carrying the instance's lineage, as the injected `tasks` do.
export type WorkflowEmit = (pending: PendingEvent) => Promise<Envelope>;

export interface WorkflowContext<
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
> {
  execute: Execute;
  // `config.tasks`, bound to the instance's lineage.
  tasks: BoundTasks<Tasks>;
  emit: WorkflowEmit;
  workflowId: string;
  // Aborts when the router stops; `execute` refuses new steps once it fires.
  signal: AbortSignal;
}

export interface WorkflowSpec<
  Trigger extends TriggerDef,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
> {
  name: string;
  // The event or command whose arrival spawns an instance.
  trigger: Trigger;
  handler: (
    event: Envelope<z.infer<Trigger["schema"]>>,
    ctx: WorkflowContext<Tasks>,
  ) => Promise<void>;
}

export interface WorkflowDef {
  readonly name: string;
  readonly trigger: TriggerDef;
  readonly handler: (event: Envelope, ctx: WorkflowContext) => Promise<void>;
}

/**
 * Instances are memory-only, like a pipeline's: a restart abandons whatever was
 * awaiting, and a human re-triggers.
 */
export function defineWorkflow<
  Trigger extends TriggerDef,
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
>(spec: WorkflowSpec<Trigger, Tasks>): WorkflowDef {
  return {
    name: spec.name,
    trigger: spec.trigger,
    handler: spec.handler as WorkflowDef["handler"],
  };
}

// One step, as the router hands it to the process side.
export interface StepRun {
  workflowId: string;
  workflow: string;
  command: StepCommand;
  cwd?: string;
  // Built from `ExecuteSpec.result`.
  result?: z.ZodObject;
  reopen?: StepCommand;
  lineage: DispatchMetadata;
}

export interface StepRunOptions {
  // Aborting kills the step's process; the run is failed either way.
  signal?: AbortSignal;
  onDispatched?(taskId: string): void;
}

// The seam to the process side, so router tests need no PTY.
export interface StepExecutor {
  run(step: StepRun, options?: StepRunOptions): Promise<{ taskId: string; outcome: TaskOutcome }>;
}
