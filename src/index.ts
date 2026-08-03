// Public API barrel for `event-orchid`.
export {
  event,
  buildEventRegistry,
  isReservedEventName,
  RESERVED_EVENT_PREFIX,
} from "./event-store/event.js";
export type {
  EventDef,
  Envelope,
  PendingEvent,
  EventRegistry,
} from "./event-store/event.js";
export { EventStore, DEFAULT_STREAM, ConcurrencyError, AppendConflictError } from "./event-store/event-store.js";
export type {
  NewEventRow,
  StoredEventRow,
  ReadOptions,
  EventStoreOptions,
  ExpectedVersion,
  AppendToStream,
  AppendResult,
} from "./event-store/event-store.js";
export { loadConfig, ConfigError, DEFAULT_PORT } from "./config/config.js";
export type {
  OrchidConfig,
  ResolvedOrchidConfig,
  LoadedConfig,
} from "./config/config.js";
export { task, isReservedTaskType, RESERVED_TASK_PREFIX } from "./tasks/task.js";
export type { TaskDef, TaskSpec, TaskSnapshot, PromptRenderer } from "./tasks/task.js";
// The system events and tasks, plus the `orchidEvents`/`orchidTasks` aggregates
// that register them.
export * from "./orchidEvents.js";
export * from "./orchidTasks.js";
export { foldTask, TaskBoard } from "./tasks/task-board.js";
export type {
  TaskState,
  TaskStatus,
  TaskMap,
  TaskFilter,
  TaskBoardOptions,
  WarningHook,
} from "./tasks/task-board.js";
export { EventLog } from "./event-store/event-log.js";
export type {
  EventLogStore,
  EventLogOptions,
  AppendOptions,
  LogReadOptions,
  ReadThenLiveOptions,
  Subscriber,
} from "./event-store/event-log.js";
export { definePipeline } from "./pipelines/pipeline.js";
export type {
  PipelineDef,
  PipelineSpec,
  PipelineSetup,
  PipelineActionInjection,
  PipelineEmit,
} from "./pipelines/pipeline.js";
export { PipelineRouter, UNKNOWN_PIPELINE_NAME } from "./pipelines/pipeline-router.js";
export type {
  PipelineRouterOptions,
  PipelineInstance,
  PipelineStatus,
  OrphanedOutcome,
} from "./pipelines/pipeline-router.js";
export { defineFeeder, feederOrigin } from "./feeders/feeder.js";
export type {
  FeederDef,
  FeederSpec,
  FeederContext,
  FeederEvents,
  FeederReadOptions,
} from "./feeders/feeder.js";
export { FeederHost } from "./feeders/feeder-host.js";
export type {
  FeederHostOptions,
  FeederHealth,
  FeederStatus,
  FeederCrash,
  FeederBackoff,
} from "./feeders/feeder-host.js";
export { UiHost, resolveUiEntrypoint } from "./ui/ui-host.js";
export type { UiEntry, UiHostOptions, ServedUi, ResolvedUiEntrypoint } from "./ui/ui-host.js";
export { LaunchHost, LaunchError } from "./launch/launch-host.js";
export type {
  LaunchEntry,
  LaunchHealth,
  LaunchStatus,
  LaunchHostOptions,
  LaunchBackoff,
} from "./launch/launch-host.js";
export {
  SessionHost,
  SessionError,
  sessionOrigin,
  SESSION_ORIGIN_PREFIX,
} from "./sessions/session-host.js";
export type {
  SessionConfig,
  SessionCommand,
  SessionTask,
  SessionHealth,
  SessionStatus,
  SessionHostOptions,
  SessionTaskBoard,
  TaskRelease,
} from "./sessions/session-host.js";
// Where a task session's output is kept once the session is gone: the table, and
// the buffer that writes into it.
export { TaskLogStore } from "./logs/task-log-store.js";
export type { TaskLogStoreOptions, TaskLogSummary } from "./logs/task-log-store.js";
export { TaskLogRecorder } from "./logs/task-log-recorder.js";
export type { TaskLogRecorderOptions, TaskLogSink } from "./logs/task-log-recorder.js";
export { PtyTerminal, PtyError, loadNodePty } from "./pty/pty-terminal.js";
export type { PtyTerminalOptions } from "./pty/pty-terminal.js";
export { shellQuote } from "./pty/shell-quote.js";
export { spawnShellPty, killProcessGroup } from "./pty/shell-pty.js";
export type { ShellPtyOptions } from "./pty/shell-pty.js";
export { logFeederContext } from "./feeders/feeder-log.js";
export type { FeederLog } from "./feeders/feeder-log.js";
export { loadFeeder, FeederLoadError } from "./feeders/feeder-module.js";
export { TaskService } from "./tasks/task-service.js";
export type {
  TaskServiceOptions,
  TaskDefRegistry,
  TaskQuery,
  ClaimRequest,
  ClaimedTask,
  CompletionResult,
  WaitOptions,
  WaitResult,
  TaskOutcome,
} from "./tasks/task-service.js";
export { createOrchidServer } from "./server/server.js";
export type { OrchidServer, OrchidServerOptions } from "./server/server.js";
export {
  CheckpointService,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_UPLOAD_BYTES,
  DEFAULT_MAX_REQUEST_BYTES,
  SKIP_BINARY,
  SKIP_TOO_LARGE,
} from "./checkpoints/checkpoint-service.js";
export type {
  CheckpointServiceOptions,
  CheckpointTaskLookup,
  CheckpointResult,
  CheckpointFileEntry,
} from "./checkpoints/checkpoint-service.js";
export { CHANGES_DIR, CHANGES_ROUTE, checkpointRef } from "./checkpoints/checkpoint-store.js";
export type { CheckpointPhase, CheckpointSide } from "./checkpoints/checkpoint-store.js";
export {
  HttpError,
  NoPendingTask,
  UnknownTask,
  UnregisteredTaskType,
  TaskAlreadyTerminal,
  CompletionValidationError,
  PromptRenderError,
} from "./utils/errors.js";
