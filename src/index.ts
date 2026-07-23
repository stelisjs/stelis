// Public API barrel for `event-orchid`.
// Populated TBD (task(), definePipeline, …).
export { event, buildEventRegistry } from "./event.js";
export type {
  EventDef,
  Envelope,
  PendingEvent,
  EventRegistry,
} from "./event.js";
export { EventStore, DEFAULT_STREAM, ConcurrencyError, AppendConflictError } from "./event-store.js";
export type {
  NewEventRow,
  StoredEventRow,
  ReadOptions,
  EventStoreOptions,
  ExpectedVersion,
  AppendToStream,
  AppendResult,
} from "./event-store.js";
export { loadConfig, ConfigError, DEFAULT_PORT } from "./config.js";
export type {
  OrchidConfig,
  ResolvedOrchidConfig,
  LoadedConfig,
  PipelineDef,
  FeederDef,
} from "./config.js";
export { task } from "./task.js";
export type { TaskDef, TaskSpec } from "./task.js";
export {
  taskEvents,
  TASK_EVENT_TYPES,
  TaskDispatched,
  TaskClaimed,
  TaskAskPending,
  TaskAnswered,
  TaskSucceeded,
  TaskFailed,
} from "./task-events.js";
export { foldTask, nextTaskId, TaskBoard } from "./task-board.js";
export type {
  TaskState,
  TaskStatus,
  OpenAsk,
  TaskMap,
  TaskFilter,
  TaskBoardOptions,
  WarningHook,
} from "./task-board.js";
export { EventLog } from "./event-log.js";
export type {
  EventLogStore,
  EventLogOptions,
  AppendOptions,
  EnvelopeOverrides,
  LogReadOptions,
  ReadThenLiveOptions,
  Subscriber,
} from "./event-log.js";
