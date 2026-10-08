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
export { secret } from "./event-store/secret.js";
export type {
  CommandDef,
  CommandOutcome,
  CommandRegistry,
  EntryDef,
  Pending,
  PendingCommand,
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
export { definePlugin } from "./config/plugin.js";
export type { StelisPlugin } from "./config/plugin.js";
export type {
  FieldOption,
  FieldOptionsSource,
  PluginOptionsProvider,
  PluginOptionsContext,
} from "./config/plugin-options.js";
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
export type { Secret, SecretManager, SecretRef } from "./event-store/secret-ref.js";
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
  WorkflowTrigger,
  WorkflowSpec,
  WorkflowConcurrency,
  WorkflowTriggers,
  WorkflowContext,
  WorkflowEmit,
  WorkflowSend,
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
export { TriggerRegistry, TRIGGERS_STREAM } from "./triggers/trigger-registry.js";
export {
  TriggerDispatcher,
  triggerOrigin,
  matchesTrigger,
  renderTriggerPayload,
  renderTriggerText,
  TRIGGER_HOP_LIMIT,
  TRIGGER_ORIGIN_PREFIX,
} from "./triggers/trigger-dispatcher.js";
export { sendChatMessageHandler, sendBotReplyHandler } from "./bots/send-chat-message.js";
export { foldChat, ChatBoard } from "./bots/chat-board.js";
export type { ChatState, ChatMap, ChatBoardOptions } from "./bots/chat-board.js";
export { BotSessionHost, BotSessionError } from "./bots/bot-session-host.js";
export type {
  BotSessionHostOptions,
  BotSessionLog,
  RunningSession,
} from "./bots/bot-session-host.js";
export { ChatService } from "./bots/chat-service.js";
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
export { cron } from "./tasks/cron.js";
export type { CronTrigger } from "./tasks/cron.js";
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

export type { Attachment, BotAttachment } from "./bots/attachment.js";
export type { BotChatMessage } from "./bots/bot.js";

export { AttachmentStore } from "./bots/attachment-store.js";
export type { UploadOptions } from "./bots/attachment-store.js";

export type { AttachmentWriter, AttachmentSource } from "./bots/attachment-store.js";
