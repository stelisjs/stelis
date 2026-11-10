export {
  event,
  uiEvent,
  buildEventRegistry,
  isReservedEventName,
  DEFAULT_STREAM,
  RESERVED_EVENT_PREFIX,
} from "./core/events/event.js";
export type {
  EventDef,
  UiEventDef,
  Envelope,
  EventKind,
  PendingEvent,
  EventRegistry,
} from "./core/events/event.js";
export {
  command,
  uiCommand,
  query,
  buildCommandRegistry,
  buildQueryRegistry,
} from "./core/events/command.js";
export { secret } from "./core/events/secret.js";
export type {
  CommandDef,
  CommandRecord,
  CommandResult,
  UiCommandDef,
  CommandOutcome,
  CommandReceipt,
  CommandRegistry,
  EntryDef,
  Pending,
  PendingCommand,
  PendingQuery,
  QueryDef,
  QueryRegistry,
  QueryResult,
} from "./core/events/command.js";
export { Queries } from "./core/events/queries.js";
export type { QueriesOptions } from "./core/events/queries.js";
export { EventStore } from "./adapters/postgres/event-store.js";
export { ConcurrencyError, AppendConflictError } from "./core/events/ports.js";
export type { EventStoreOptions } from "./adapters/postgres/event-store.js";
export type {
  NewEventRow,
  StoredEventRow,
  ExpectedVersion,
  AppendToStream,
  AppendResult,
} from "./core/events/ports.js";
export { readLastEvent } from "./client/stelis-api.js";
export { resolveStelisUrl } from "./cli/stelis-url.js";
export type { ReadLastEventOptions, EventSelector } from "./client/stelis-api.js";
export { StelisError } from "./client/http.js";
export { ConfigError, DEFAULT_PORT } from "./core/config/config.js";
export { loadConfig } from "./adapters/fs/load-config.js";
export type { StelisMcpConfig, McpTool } from "./core/config/mcp-tools.js";
export type { StelisConfig, ResolvedStelisConfig, LoadedConfig } from "./core/config/config.js";
export { definePlugin } from "./core/config/plugin.js";
export type { StelisPlugin } from "./core/config/plugin.js";
export type {
  FieldOption,
  FieldOptionsSource,
  PluginOptionsProvider,
  PluginOptionsContext,
} from "./core/plugins/plugin-options.js";
export { defineRunType, RESERVED_RUN_PREFIX } from "./core/runs/run.js";
export type { RunDef, RunSpec } from "./core/runs/run.js";
export * from "./core/system/stelis-events.js";
export * from "./core/system/stelis-runs.js";
export { foldRun, RunBoard } from "./core/runs/run-board.js";
export type {
  RunState,
  RunStatus,
  RunMap,
  RunBoardOptions,
  WarningHook,
} from "./core/runs/run-board.js";
export { EventLog } from "./core/events/event-log.js";
export { projection } from "./core/events/projection.js";
export type {
  Projection,
  ProjectionSpec,
  GetterSpec,
  Bound,
  GetStateOptions,
  UnionProjectionSpec,
  Reducer,
} from "./core/events/projection.js";
export type { Secret, SecretManager, SecretRef } from "./core/events/secret-ref.js";
export type {
  EventLogOptions,
  AppendOptions,
  LogReadOptions,
  ReadThenLiveOptions,
  Subscriber,
} from "./core/events/event-log.js";
export type { EventLogStore } from "./core/events/ports.js";
export {
  defineWorkflow,
  defineHandler,
  workflowOrigin,
  workflowNameFromOrigin,
  handlerOrigin,
  WorkflowStepFailure,
  WORKFLOW_ORIGIN_PREFIX,
  HANDLER_ORIGIN_PREFIX,
} from "./core/runs/workflow.js";
export type {
  WorkflowDef,
  WorkflowRecord,
  WorkflowTrigger,
  WorkflowSpec,
  WorkflowConcurrency,
  WorkflowTriggers,
  WorkflowContext,
  WorkflowEmit,
  WorkflowSend,
  GetState,
  HandlerDef,
  HandlerSpec,
  HandlerContext,
  RunCompletion,
  QueryContext,
  QueryHandlerDef,
  QueryHandlerSpec,
  Lineage,
  Execute,
  ExecuteSpec,
  StepCommand,
  StepTags,
  StepEnd,
  StepEnding,
  StepResult,
  StepExit,
  StepReport,
  StepRun,
  StepRunOptions,
  StepExecution,
  StepExecutor,
} from "./core/runs/workflow.js";
export { WorkflowRouter, UNKNOWN_WORKFLOW_NAME } from "./core/runs/workflow-router.js";
export type {
  WorkflowRouterOptions,
  WorkflowInstance,
  WorkflowStatus,
  OrphanedOutcome,
} from "./core/runs/workflow-router.js";
export { WorkflowStepHost } from "./core/runs/workflow-step-host.js";
export type {
  WorkflowStepHostOptions,
  WorkflowStepLog,
  WorkflowStepBoard,
} from "./core/runs/workflow-step-host.js";
export type { HandlerResult } from "./core/runs/workflow.js";
export type { WorkflowOutcome } from "./core/runs/workflow-router.js";
export {
  defineBot,
  botOrigin,
  renderBotPrompt,
  resolveBotState,
  toolName,
  BOT_ORIGIN_PREFIX,
} from "./core/bots/bot.js";
export type {
  BotDef,
  BotSpec,
  BotSession,
  BotSessionContext,
  BotCli,
  BotConfig,
  ResolvedBotState,
  BotTool,
  ChatMessage,
} from "./core/bots/bot.js";
export { defineDynamicBotTemplate, instantiateDynamicBot } from "./core/bots/dynamic-bot.js";
export type {
  DynamicBotPrompts,
  DynamicBotInstanceOptions,
  DynamicBotTemplateSpec,
  DynamicBotTemplateDef,
} from "./core/bots/dynamic-bot.js";
export { DynamicBotRegistry, DynamicBotError } from "./core/bots/dynamic-bot-registry.js";
export type { DynamicBotInstance, DynamicBotRefusal } from "./core/bots/dynamic-bot-registry.js";
export { TriggerRegistry, TRIGGERS_STREAM } from "./core/triggers/trigger-registry.js";
export {
  TriggerDispatcher,
  triggerOrigin,
  matchesTrigger,
  renderTriggerPayload,
  renderTriggerText,
  TRIGGER_HOP_LIMIT,
  TRIGGER_ORIGIN_PREFIX,
} from "./core/triggers/trigger-dispatcher.js";
export { sendChatMessageHandler, sendBotReplyHandler } from "./core/bots/send-chat-message.js";
export { foldChat, ChatBoard } from "./core/bots/chat-board.js";
export type { ChatState, ChatMap, ChatBoardOptions } from "./core/bots/chat-board.js";
export { BotSessionHost } from "./core/bots/bot-session-host.js";
export type {
  BotSessionHostOptions,
  BotSessionLog,
  RunningSession,
} from "./core/bots/bot-session-host.js";
export { ChatService } from "./core/bots/chat-service.js";
export type {
  ChatServiceOptions,
  ChatSummary,
  ChatStatus,
  ChatWaitOptions,
  ChatWaitResult,
  ChatSessions,
  ChatUpload,
} from "./core/bots/chat-service.js";
export type { BotToolResult } from "./core/events/send-command.js";
export { UiHost, resolveUiEntrypoint } from "./adapters/http/ui-host.js";
export type { UiHostOptions, ServedUi, ResolvedUiEntrypoint } from "./adapters/http/ui-host.js";
export type { UiEntry } from "./core/config/config.js";
export { cron } from "./core/runs/cron.js";
export type { CronTrigger } from "./core/runs/cron.js";
export { parseCron, CronSchedule, CronParseError } from "./core/runs/cron-schedule.js";
export type {
  SessionHealth,
  SessionStatus,
  ReopenRefusal,
  SessionReopens,
  SessionTerminals,
  TerminalHost,
} from "./core/runs/terminals.js";
export { RunLogStore } from "./adapters/postgres/run-log-store.js";
export type { RunLogStoreOptions } from "./adapters/postgres/run-log-store.js";
export type { RunLogEntry, RunLogQuery, RunLogPage } from "./core/runs/ports.js";
export { RunLogRecorder } from "./core/runs/run-log-recorder.js";
export type { RunLogRecorderOptions } from "./core/runs/run-log-recorder.js";
export type { RunLogSink, RunLogReads } from "./core/runs/ports.js";
export { sh, shellQuote, type ShellValue } from "./adapters/pty/shell-quote.js";
export type { ProcessHost, ProcessHandle, ProcessSpec } from "./core/runs/ports.js";
export { RunService } from "./core/runs/run-service.js";
export type {
  RunServiceOptions,
  CompletionResult,
  WaitOptions,
  WaitResult,
  RunOutcome,
} from "./core/runs/run-service.js";
export {
  UnknownRun,
  UnregisteredRunType,
  RunAlreadyTerminal,
  CompletionValidationError,
  UnknownBot,
  UnknownChat,
  UnknownWorkflow,
  UnknownTool,
  NotAChatSession,
  ToolInputError,
  UnknownAttachment,
  UploadRefused,
  InvalidTriggers,
  TriggersConflict,
  UnknownPlugin,
  PluginSettingsRefused,
  UnknownFieldOptions,
  PluginNotConfigured,
} from "./core/runs/errors.js";
export type { PluginSettingsRefusal } from "./core/runs/errors.js";

export type { Attachment, BotAttachment } from "./core/bots/attachment.js";
export type { BotChatMessage } from "./core/bots/bot.js";

export type { UploadOptions } from "./core/bots/attachment.js";

export type { AttachmentWriter, AttachmentSource } from "./core/bots/ports.js";
export { AttachmentUrls } from "./core/bots/attachment-urls.js";
