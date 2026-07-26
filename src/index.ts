// Public API barrel for `event-orchid`.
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
  FeederDef,
} from "./config.js";
export { task, isReservedTaskType, RESERVED_TASK_PREFIX } from "./task.js";
export type { TaskDef, TaskSpec } from "./task.js";
// The system tasks and events, plus the aggregates that register them. A new
// system task is exported from here by adding it inside `src/system/`.
export * from "./system/index.js";
export { foldTask, TaskBoard } from "./task-board.js";
export type {
  TaskState,
  TaskStatus,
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
export { definePipeline } from "./pipeline.js";
export type {
  PipelineDef,
  PipelineSpec,
  PipelineSetup,
  PipelineActionInjection,
  PipelineEmit,
} from "./pipeline.js";
export { PipelineRouter, UNKNOWN_PIPELINE_NAME } from "./pipeline-router.js";
export type {
  PipelineRouterOptions,
  PipelineInstance,
  PipelineStatus,
  OrphanedOutcome,
} from "./pipeline-router.js";
export { TaskService } from "./task-service.js";
export type {
  TaskServiceOptions,
  TaskDefRegistry,
  ClaimRequest,
  ClaimedTask,
  WaitOptions,
  WaitResult,
  TaskOutcome,
} from "./task-service.js";
export {
  NoPendingTask,
  UnknownTask,
  UnregisteredTaskType,
  TaskAlreadyTerminal,
  CompletionValidationError,
} from "./errors.js";
