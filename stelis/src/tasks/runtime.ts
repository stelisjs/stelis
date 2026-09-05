// What makes a task call actually dispatch: the task registry both directions,
// the dispatch hook installed at startup, and the scope binding that stamps a
// handler or workflow instance's lineage onto the dispatches it makes.

import { uuidv7 } from "uuidv7";
import type { z } from "zod";
import type { EventLog } from "../event-store/event-log.js";
import { TaskDispatched } from "../stelisEvents.js";
import { stelisTasks } from "../stelisTasks.js";
import {
  dispatchTask,
  isReservedTaskType,
  setDispatch,
  RESERVED_TASK_PREFIX,
  type DispatchMetadata,
  type TaskDef,
} from "./task.js";
import type { TaskDefRegistry } from "./task-service.js";

// Resolves a task definition to its `config.tasks` key, the `taskType` stamped
// on a dispatch. `LoadedConfig` satisfies this shape.
export interface TaskTypeRegistry {
  taskTypeOf(def: TaskDef): string | undefined;
}

// Both directions of the task registry: def→type for a dispatch, type→def for
// the outcome schemas a completion validates against.
export interface TaskRegistry extends TaskTypeRegistry, TaskDefRegistry {}

/**
 * Builds the registry the runtime and the {@link TaskService} read: the tasks in
 * `config.tasks` plus the system tasks. A `config.tasks` key in the reserved
 * namespace is rejected, so a reserved type always resolves to the definition
 * Stelis ships.
 */
export function buildTaskRegistry(tasks: Record<string, TaskDef> = {}): TaskRegistry {
  const byType = new Map<string, TaskDef>();
  const byDef = new Map<TaskDef, string>();

  for (const [taskType, def] of Object.entries(tasks)) {
    if (isReservedTaskType(taskType)) {
      throw new Error(
        `Task type "${taskType}" is reserved: the "${RESERVED_TASK_PREFIX}" namespace ` +
          `belongs to the tasks Stelis ships. Rename the entry in \`config.tasks\`.`,
      );
    }
    byType.set(taskType, def);
    byDef.set(def, taskType);
  }
  for (const [taskType, def] of Object.entries(stelisTasks)) {
    byType.set(taskType, def);
    byDef.set(def, taskType);
  }

  return {
    taskTypeOf: (def) => byDef.get(def),
    taskDefOf: (taskType) => byType.get(taskType),
  };
}

export interface Runtime {
  log: EventLog;
  registry: TaskTypeRegistry;
}

export interface DispatchResult {
  taskId: string;
}

// Same keys as the source registry, but each call dispatches with the bound
// metadata stamped and resolves to the dispatch result.
export type BoundTasks<R extends Record<string, TaskDef>> = {
  [K in keyof R]: R[K] extends TaskDef<infer Input>
    ? (input: z.input<Input>) => Promise<DispatchResult>
    : never;
};

// Origin for an unbound dispatch: a task called directly (CLI, a standalone
// script) rather than through a handler or workflow.
const UNBOUND_ORIGIN = "cli";

/**
 * Installs the runtime the dispatch hook resolves; called by `stelis start` (and
 * tests) once the log and board are up. Until then, dispatching a task throws the
 * "no stelis runtime" error.
 */
export function installRuntime(installed: Runtime): void {
  setDispatch((def, input, metadata) => dispatch(installed, def, input, metadata));
}

// Clears the installed runtime, restoring the "no stelis runtime" error. For
// shutdown and test isolation.
export function uninstallRuntime(): void {
  setDispatch(undefined);
}

// Links a bound definition back to the original, so taskType resolution keys off
// the original's identity and rebinding an already-bound registry rebinds the
// original rather than a wrapper.
const originalOf = new WeakMap<TaskDef, TaskDef>();

/**
 * Returns a registry of the same shape whose task calls dispatch with `metadata`
 * stamped as lineage, the only way correlation reaches a dispatch. `onDispatch`
 * runs before each dispatch is attempted.
 */
export function bindTasks<R extends Record<string, TaskDef>>(
  registry: R,
  metadata: DispatchMetadata,
  onDispatch?: () => void,
): BoundTasks<R> {
  const bound: Record<string, TaskDef> = {};
  for (const [key, def] of Object.entries(registry)) {
    bound[key] = bindTask(def, metadata, onDispatch);
  }
  return bound as unknown as BoundTasks<R>;
}

function bindTask<Input extends z.ZodObject>(
  def: TaskDef<Input>,
  metadata: DispatchMetadata,
  onDispatch?: () => void,
): TaskDef<Input> {
  const original = (originalOf.get(def) ?? def) as TaskDef<Input>;
  const bound = ((input: z.input<Input>) => {
    onDispatch?.();
    return dispatchTask(original, input, metadata);
  }) as TaskDef<Input>;
  // Carries the spec fields onto the bound callable.
  Object.assign(bound, original);
  originalOf.set(bound, original);
  return bound;
}

// Resolves the task type, mints a task id, and appends `stelis.TaskDispatched`.
// `metadata`, when present, is the event's lineage; without it the append is a
// root event with the CLI origin.
async function dispatch(
  runtime: Runtime,
  def: TaskDef,
  input: Record<string, unknown>,
  metadata?: DispatchMetadata,
): Promise<DispatchResult> {
  const taskType = runtime.registry.taskTypeOf(def);
  if (taskType === undefined) {
    throw new Error(
      "Cannot dispatch a task that is not registered in `config.tasks`. Add the " +
        "task to the `tasks` map in your config so it has a task type.",
    );
  }

  const taskId = uuidv7();
  await runtime.log.append(TaskDispatched.create({ taskId, taskType, input }), {
    origin: metadata?.origin ?? UNBOUND_ORIGIN,
    taskId,
    causationId: metadata?.causationId,
    correlationId: metadata?.correlationId,
    workflowId: metadata?.workflowId,
  });

  return { taskId };
}
