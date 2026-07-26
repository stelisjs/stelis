// Everything Orchid defines and registers itself, under the reserved `orchid.*`
// namespace: the task lifecycle events, and one module per system task holding
// that task plus its outcome events. Adding another system task means a new
// module beside `ask.ts` and an entry in each aggregate below — nothing outside
// this folder changes.

import type { TaskDef } from "../task.js";
import { ASK_TASK_TYPE, askEvents, askTask } from "./ask.js";
import { taskLifecycleEvents } from "./task-lifecycle.js";

// Every `orchid.*` event definition, keyed for the append registry. An append
// resolves its type here and throws on a miss, so every system event belongs in
// this aggregate — including each system task's outcome events.
export const systemEvents = {
  ...taskLifecycleEvents,
  ...askEvents,
} as const;

// Reserved task type → definition, for every system task. Resolvable without the
// user declaring anything in `config.tasks`.
export const systemTasks: Record<string, TaskDef> = { [ASK_TASK_TYPE]: askTask };

export * from "./task-lifecycle.js";
export * from "./ask.js";
