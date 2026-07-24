import { uuidv7 } from "uuidv7";
import type { z } from "zod";
import type { EventLog } from "./event-log.js";
import type { TaskBoard } from "./task-board.js";
import { TaskDispatched } from "./task-events.js";
import { dispatchTask, setDispatch, type DispatchMetadata, type TaskDef } from "./task.js";

export type { DispatchMetadata } from "./task.js";

// Resolves a task definition to its `config.tasks` key — the `taskType` stamped
// on a dispatch. `LoadedConfig` satisfies this shape.
export interface TaskTypeRegistry {
  taskTypeOf(def: TaskDef): string | undefined;
}

export interface Runtime {
  log: EventLog;
  taskBoard: TaskBoard;
  registry: TaskTypeRegistry;
}

export interface DispatchResult {
  taskId: string;
}

// Same keys as the source registry, but each call dispatches with the bound
// metadata stamped and resolves to the dispatch result.
export type BoundTasks<R extends Record<string, TaskDef>> = {
  [K in keyof R]: R[K] extends TaskDef<infer Input>
    ? (input: z.infer<Input>) => Promise<DispatchResult>
    : never;
};

// Origin for an unbound dispatch — a task called directly (CLI, a standalone
// script) rather than through a pipeline.
const UNBOUND_ORIGIN = "cli";

/**
 * Installs the runtime the dispatch hook resolves; called by `orchid start` (and
 * tests) once the log and board are up. Until then, dispatching a task throws the
 * "no orchid runtime" error.
 */
export function installRuntime(installed: Runtime): void {
  setDispatch((def, input, metadata) => dispatch(installed, def, input, metadata));
}

// Clears the installed runtime, restoring the "no orchid runtime" error. For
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
 * stamped as lineage — the only way correlation reaches a dispatch.
 */
export function bindTasks<R extends Record<string, TaskDef>>(
  registry: R,
  metadata: DispatchMetadata,
): BoundTasks<R> {
  const bound: Record<string, TaskDef> = {};
  for (const [key, def] of Object.entries(registry)) {
    bound[key] = bindTask(def, metadata);
  }
  return bound as unknown as BoundTasks<R>;
}

function bindTask<Input extends z.ZodObject>(
  def: TaskDef<Input>,
  metadata: DispatchMetadata,
): TaskDef<Input> {
  const original = (originalOf.get(def) ?? def) as TaskDef<Input>;
  const bound = ((input: z.infer<Input>) =>
    dispatchTask(original, input, metadata)) as TaskDef<Input>;
  // Carries the spec fields onto the bound callable.
  Object.assign(bound, original);
  originalOf.set(bound, original);
  return bound;
}

// Resolves the task type, mints a task id, and appends `orchid.TaskDispatched`.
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
    pipelineId: metadata?.pipelineId,
  });

  return { taskId };
}
