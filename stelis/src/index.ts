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
export {
  emit,
  emitAll,
  readEvents,
  readLastEvent,
  resolveStelisUrl,
  send,
} from "./client/stelis-api.js";
export type {
  EmitOptions,
  SendOptions,
  ReadEventsOptions,
  ReadLastEventOptions,
  EventSelector,
  RunLineage,
} from "./client/stelis-api.js";
export { StelisError } from "./client/http.js";
export { loadConfig, ConfigError, DEFAULT_PORT } from "./config/config.js";
export type { StelisMcpConfig, McpTool } from "./mcp/project-tools.js";
export type { StelisConfig, ResolvedStelisConfig, LoadedConfig } from "./config/config.js";
export { connectorEventName, isConnectorTrigger, connectorEvent } from "./connectors/connector.js";
export type {
  Connector,
  ConnectorDiagnostic,
  ConnectorSource,
  ConnectorStartContext,
  ConnectorTriggerDef,
} from "./connectors/connector.js";
export {
  ConnectorIngestion,
  checkpointStreamId,
  connectorOrigin,
  receiptStreamId,
} from "./connectors/ingestion.js";
export type { ConnectorBoundary, ConnectorPosition } from "./connectors/ingestion.js";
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
  OrphanedOutcome,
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
export type { WorkflowResult } from "./tasks/workflow.js";
export type { WorkflowOutcome } from "./tasks/workflow-router.js";
export {
  defineBot,
  botOrigin,
  renderBotPrompt,
  resolveBotState,
  BOT_ORIGIN_PREFIX,
} from "./bots/bot.js";
export type {
  BotDef,
  BotSpec,
  BotSession,
  BotSessionContext,
  BotCli,
  ResolvedBotState,
  BotTool,
  ChatMessage,
} from "./bots/bot.js";
export { defineDynamicBotTemplate, instantiateDynamicBot } from "./bots/dynamic-bot.js";
export type {
  DynamicBotPrompts,
  DynamicBotInstanceOptions,
  DynamicBotConfig,
  DynamicBotCli,
  DynamicBotTemplateSpec,
  DynamicBotTemplateDef,
} from "./bots/dynamic-bot.js";
export { DynamicBotRegistry, DynamicBotError } from "./bots/dynamic-bot-registry.js";
export type { DynamicBotInstance } from "./bots/dynamic-bot-registry.js";
export { BotTriggers, renderTriggerMessage } from "./bots/bot-triggers.js";
export { foldChat, ChatBoard } from "./bots/chat-board.js";
export type { ChatState, ChatMap, ChatBoardOptions } from "./bots/chat-board.js";
export { BotSessionHost, BotSessionError } from "./bots/bot-session-host.js";
export type {
  BotSessionHostOptions,
  BotSessionLog,
  RunningSession,
} from "./bots/bot-session-host.js";
export { ChatService, splitMessage } from "./bots/chat-service.js";
export type {
  ChatServiceOptions,
  BotToolResult,
  ChatSummary,
  ChatStatus,
  ChatWaitOptions,
  ChatWaitResult,
  ChatSessions,
} from "./bots/chat-service.js";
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
export type { SessionHealth, SessionStatus, ReopenRefusal } from "./runs/terminal.js";
// Where a run's output is kept once the process that hosted it is gone: the
// table, and the buffer that writes into it.
export { TaskLogStore } from "./logs/task-log-store.js";
export type {
  TaskLogStoreOptions,
  TaskLogSummary,
  TaskLogEntry,
  TaskLogQuery,
  TaskLogPage,
} from "./logs/task-log-store.js";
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
  UnknownBot,
  UnknownChat,
  UnknownWorkflow,
  UnknownTool,
  NotAChatSession,
  ToolInputError,
} from "./tasks/errors.js";
