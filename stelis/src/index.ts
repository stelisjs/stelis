// Public API barrel for `stelis`.
export {
  event,
  buildEventRegistry,
  isReservedEventName,
  DEFAULT_STREAM,
  RESERVED_EVENT_PREFIX,
} from "./event-store/event.js";
export type {
  EventDef,
  Envelope,
  EventKind,
  PendingEvent,
  EventRegistry,
} from "./event-store/event.js";
export { command, buildCommandRegistry } from "./event-store/command.js";
export type {
  CommandDef,
  CommandOutcome,
  CommandRegistry,
  Pending,
  PendingCommand,
  TriggerDef,
} from "./event-store/command.js";
export { EventStore, ConcurrencyError, AppendConflictError } from "./event-store/event-store.js";
export type {
  NewEventRow,
  StoredEventRow,
  ReadOptions,
  EventStoreOptions,
  ExpectedVersion,
  AppendToStream,
  AppendResult,
} from "./event-store/event-store.js";
export { emit, emitAll, readEvents, resolveStelisUrl, send } from "./client/stelis-api.js";
export type {
  EmitOptions,
  SendOptions,
  ReadEventsOptions,
  EventSelector,
  RunLineage,
} from "./client/stelis-api.js";
export { StelisError } from "./client/http.js";
export { loadConfig, ConfigError, DEFAULT_PORT } from "./config/config.js";
export type {
  StelisConfig,
  ResolvedStelisConfig,
  LoadedConfig,
} from "./config/config.js";
export { task, isReservedTaskType, RESERVED_TASK_PREFIX } from "./tasks/task.js";
export type { TaskDef, TaskSpec, TaskSnapshot, PromptRenderer } from "./tasks/task.js";
// The system events and tasks, plus the `stelisEvents`/`stelisTasks` aggregates
// that register them.
export * from "./stelisEvents.js";
export * from "./stelisTasks.js";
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
export { definePipeline } from "./tasks/pipeline.js";
export type {
  PipelineDef,
  PipelineSpec,
  PipelineSetup,
  PipelineActionInjection,
  PipelineEmit,
} from "./tasks/pipeline.js";
export { PipelineRouter, UNKNOWN_PIPELINE_NAME } from "./tasks/pipeline-router.js";
export type {
  PipelineRouterOptions,
  PipelineInstance,
  PipelineStatus,
  OrphanedOutcome,
} from "./tasks/pipeline-router.js";
export {
  defineWorkflow,
  defineHandler,
  workflowOrigin,
  workflowNameFromOrigin,
  handlerOrigin,
  WorkflowStepFailure,
  WORKFLOW_ORIGIN_PREFIX,
  HANDLER_ORIGIN_PREFIX,
} from "./tasks/workflow.js";
export type {
  WorkflowDef,
  WorkflowSpec,
  WorkflowContext,
  WorkflowEmit,
  Fold,
  FoldOptions,
  HandlerDef,
  HandlerSpec,
  HandlerContext,
  Execute,
  ExecuteSpec,
  StepCommand,
  StepResult,
  StepRun,
  StepRunOptions,
  StepExecutor,
} from "./tasks/workflow.js";
export { WorkflowRouter, UNKNOWN_WORKFLOW_NAME } from "./tasks/workflow-router.js";
export type {
  WorkflowRouterOptions,
  WorkflowInstance,
  WorkflowStatus,
} from "./tasks/workflow-router.js";
export {
  WorkflowStepHost,
  WorkflowStepError,
  stepOrigin,
  STEP_ORIGIN_PREFIX,
} from "./runs/workflow-step-host.js";
export type {
  WorkflowStepHostOptions,
  WorkflowStepLog,
  WorkflowStepBoard,
} from "./runs/workflow-step-host.js";
export { UiHost, resolveUiEntrypoint } from "./ui-host/ui-host.js";
export type { UiEntry, UiHostOptions, ServedUi, ResolvedUiEntrypoint } from "./ui-host/ui-host.js";
export {
  CronHost,
  CronError,
  cronOrigin,
  CRON_ORIGIN_PREFIX,
  CRON_DISPATCH_ORIGIN,
} from "./runs/cron-host.js";
export type {
  CronDef,
  CronHealth,
  CronHostOptions,
  CronRun,
  CronRunLog,
  CronTaskBoard,
  CronTimers,
} from "./runs/cron-host.js";
export { parseCron, CronSchedule, CronParseError } from "./runs/cron-schedule.js";
export { combineTerminals } from "./server/terminal-mux.js";
export {
  SessionHost,
  SessionError,
  sessionOrigin,
  SESSION_ORIGIN_PREFIX,
} from "./runs/session-host.js";
export type {
  SessionConfig,
  SessionCommand,
  SessionTask,
  SessionHealth,
  SessionStatus,
  SessionHostOptions,
  SessionTaskBoard,
  TaskRelease,
  TaskFailure,
  ReopenRefusal,
} from "./runs/session-host.js";
// Where a task session's output is kept once the session is gone: the table, and
// the buffer that writes into it.
export { TaskLogStore } from "./logs/task-log-store.js";
export type { TaskLogStoreOptions, TaskLogSummary } from "./logs/task-log-store.js";
export { TaskLogRecorder } from "./logs/task-log-recorder.js";
export type { TaskLogRecorderOptions, TaskLogSink } from "./logs/task-log-recorder.js";
export { PtyTerminal, PtyError, loadNodePty } from "./runs/pty-terminal.js";
export type { PtyTerminalOptions } from "./runs/pty-terminal.js";
export { shellQuote } from "./runs/shell-quote.js";
export { spawnShellPty, killProcessGroup } from "./runs/shell-pty.js";
export type { ShellPtyOptions } from "./runs/shell-pty.js";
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
export { createStelisServer } from "./server/server.js";
export type { StelisServer, StelisServerOptions, SessionReopens } from "./server/server.js";
export {
  HttpError,
  NoPendingTask,
  UnknownTask,
  UnregisteredTaskType,
  TaskAlreadyTerminal,
  CompletionValidationError,
  PromptRenderError,
} from "./tasks/errors.js";
