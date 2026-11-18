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
  EventOptions,
  Upcaster,
} from "./core/events/event.js";
export {
  command,
  uiCommand,
  query,
  buildCommandRegistry,
  buildQueryRegistry,
} from "./core/events/command.js";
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
export { ClaudeTranscripts } from "./adapters/fs/claude-transcripts.js";
export type { StelisMcpConfig, McpTool } from "./core/config/mcp-tools.js";
export type { StelisConfig, ResolvedStelisConfig, LoadedConfig } from "./core/config/config.js";
export type { Access, UserRoles } from "./core/events/access.js";
export { definePlugin } from "./core/config/plugin.js";
export type { PluginSetupGuide, StelisPlugin } from "./core/config/plugin.js";
export type {
  FieldOption,
  FieldOptionsSource,
  PluginOptionsProvider,
  PluginOptionsContext,
} from "./core/plugins/plugin-options.js";
export * from "./core/system/stelis-events.js";
export { STEP_RUN_TYPE, BOT_SESSION_RUN_TYPE } from "./core/system/stelis-runs.js";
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
export type {
  EventLogOptions,
  AppendOptions,
  LogReadOptions,
  ReadThenLiveOptions,
  Subscriber,
} from "./core/events/event-log.js";
export type { EventLogStore } from "./core/events/ports.js";
export {
  defineProcessManager,
  defineHandler,
  processManagerOrigin,
  processManagerNameFromOrigin,
  handlerOrigin,
  PROCESS_MANAGER_ORIGIN_PREFIX,
  HANDLER_ORIGIN_PREFIX,
} from "./core/runs/reaction.js";
export type {
  Concurrency,
  ProcessManagerDef,
  ProcessManagerRecord,
  ProcessManagerTrigger,
  ProcessManagerTriggers,
  ProcessManagerSpec,
  ProcessManagerContext,
  Emit,
  SendCommand,
  GetState,
  HandlerDef,
  HandlerSpec,
  HandlerContext,
  HandlerResult,
  RunCompletion,
  QueryContext,
  QueryHandlerDef,
  QueryHandlerSpec,
  Lineage,
  Role,
} from "./core/runs/reaction.js";
export { ReactionRouter, UNKNOWN_PROCESS_MANAGER_NAME } from "./core/runs/reaction-router.js";
export type {
  ReactionRouterOptions,
  ProcessManagerInstance,
  ProcessManagerStatus,
  ProcessManagerOutcome,
  CommandInstance,
} from "./core/runs/reaction-router.js";
export {
  defineBot,
  botOrigin,
  renderBotPrompt,
  resolveBotState,
  tool,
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
  ToolOptions,
  ChatMessage,
} from "./core/bots/bot.js";
export { defineDynamicBotTemplate, instantiateDynamicBot } from "./core/bots/dynamic-bot.js";
export type {
  DynamicBotPrompts,
  DynamicBotTemplateSpec,
  DynamicBotTemplateDef,
} from "./core/bots/dynamic-bot.js";
export { DynamicBotRegistry, DynamicBotError } from "./core/bots/dynamic-bot-registry.js";
export {
  defineSessionType,
  fillPrompt,
  SessionModel,
  SessionEffort,
  SessionPermissionMode,
  SessionOptions,
  SessionTypeSettings,
} from "./core/sessions/session-type.js";
export type {
  SessionTypeSpec,
  SessionTypeDef,
  SessionEnd,
  SessionTag,
} from "./core/sessions/session-type.js";
export { SessionTypeRegistry, SessionTypeError } from "./core/sessions/session-type-registry.js";
export type {
  SessionTypeRefusal,
  SessionTypeView,
  SessionTypeSettingsView,
} from "./core/sessions/session-type-registry.js";
export {
  SessionLauncher,
  SESSION_MCP_SERVER,
  sessionCommand,
  runAgentSessionHandler,
  readSessionTitleHandler,
} from "./core/sessions/session-launcher.js";
export type {
  SessionLauncherOptions,
  SessionTitles,
  RunAgentSessionOptions,
} from "./core/sessions/session-launcher.js";
export { executeCliCommandHandler } from "./core/runs/execute-cli-command.js";
export { foldRuns, newestRuns, runProjection } from "./core/runs/run-list.js";
export { chatProjection, chatSnapshots } from "./core/bots/chat-projection.js";
export type { Chats } from "./core/bots/chat-projection.js";
export type { RunList, RunSummary, RunListCommand, RunListStatus } from "./core/runs/run-list.js";
export type { DynamicBotInstance, DynamicBotRefusal } from "./core/bots/dynamic-bot-registry.js";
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
export type { StatusBarStyle } from "./shared/served-ui.js";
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
export { sh, shellQuote, type ShellValue } from "./shared/shell-quote.js";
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
  UnknownProcessManager,
  UnknownTool,
  NotAChatSession,
  ToolInputError,
  UnknownAttachment,
  UploadRefused,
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
