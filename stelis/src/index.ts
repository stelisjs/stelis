export {
  event,
  uiEvent,
  buildEventRegistry,
  isReservedEventName,
  DEFAULT_STREAM,
  RESERVED_EVENT_PREFIX,
} from "./core/eventsourcing/definitions/event.js";
export type {
  EventDef,
  UiEventDef,
  Envelope,
  EventKind,
  PendingEvent,
  EventRegistry,
  EventOptions,
  Upcaster,
} from "./core/eventsourcing/definitions/event.js";
export {
  command,
  uiCommand,
  query,
  buildCommandRegistry,
  buildQueryRegistry,
} from "./core/eventsourcing/definitions/command.js";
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
} from "./core/eventsourcing/definitions/command.js";
export { Queries } from "./core/eventsourcing/services/queries.js";
export type { QueriesOptions } from "./core/eventsourcing/services/queries.js";
export {
  ConcurrencyError,
  AppendConflictError,
} from "./core/eventsourcing/errors/event-errors.js";
export type {
  NewEventRow,
  StoredEventRow,
  ExpectedVersion,
  AppendToStream,
  AppendResult,
} from "./core/eventsourcing/ports/event-log-store.js";
export { readLastEvent } from "./client/stelis-api.js";
export { resolveStelisUrl } from "./cli/stelis-url.js";
export type {
  ReadLastEventOptions,
  EventSelector,
} from "./client/stelis-api.js";
export { StelisError } from "./client/http.js";
export { ConfigError } from "./core/config/errors/config-errors.js";
export { DEFAULT_PORT } from "./core/config/services/config.js";
export { local } from "./core/config/definitions/api.js";
export type { ApiConfig, LocalApi } from "./core/config/definitions/api.js";
export { loadConfig } from "./adapters/fs/load-config.js";
export { ClaudeTranscripts } from "./adapters/fs/claude-transcripts.js";
export type {
  StelisMcpConfig,
  McpTool,
} from "./core/config/services/mcp-tools.js";
export type {
  Group,
  HandlerList,
  StelisConfig,
  ResolvedStelisConfig,
  LoadedConfig,
} from "./core/config/services/config.js";
export type {
  Access,
  UserRoles,
} from "./core/eventsourcing/services/access.js";
export { definePlugin } from "./core/config/definitions/plugin.js";
export type {
  PluginSetupGuide,
  StelisPlugin,
} from "./core/config/definitions/plugin.js";
export type {
  FieldOption,
  FieldOptionsSource,
  PluginOptionsProvider,
  PluginOptionsContext,
} from "./core/plugins/services/plugin-options.js";
export * from "./core/system/events/stelis-events.js";
export * from "./core/system/commands/stelis-commands.js";
export {
  STEP_RUN_TYPE,
  BOT_SESSION_RUN_TYPE,
} from "./core/system/definitions/stelis-runs.js";
export { foldRun } from "./core/runs/projections/run-fold.js";
export { RunBoard } from "./core/runs/services/run-board.js";
export type {
  RunState,
  RunStatus,
  RunMap,
  WarningHook,
} from "./core/runs/projections/run-fold.js";
export type { RunBoardOptions } from "./core/runs/services/run-board.js";
export { EventLog } from "./core/eventsourcing/services/event-log.js";
export { projection } from "./core/eventsourcing/definitions/projection.js";
export type {
  Projection,
  ProjectionSpec,
  GetterSpec,
  Bound,
  GetStateOptions,
  UnionProjectionSpec,
  Reducer,
} from "./core/eventsourcing/definitions/projection.js";
export type {
  EventLogOptions,
  AppendOptions,
  LogReadOptions,
  ReadThenLiveOptions,
  Subscriber,
} from "./core/eventsourcing/services/event-log.js";
export type { EventLogStore } from "./core/eventsourcing/ports/event-log-store.js";
export {
  defineProcessManager,
  defineHandler,
  processManagerOrigin,
  processManagerNameFromOrigin,
  handlerOrigin,
  PROCESS_MANAGER_ORIGIN_PREFIX,
  HANDLER_ORIGIN_PREFIX,
} from "./core/runs/definitions/reaction.js";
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
  MachineContext,
  PickMachine,
} from "./core/runs/definitions/reaction.js";
export {
  ReactionRouter,
  UNKNOWN_PROCESS_MANAGER_NAME,
} from "./core/runs/services/reaction-router.js";
export type {
  ReactionRouterOptions,
  ProcessManagerInstance,
  ProcessManagerStatus,
  ProcessManagerOutcome,
  CommandInstance,
} from "./core/runs/services/reaction-router.js";
export {
  defineBot,
  botOrigin,
  parseMentions,
  tool,
  toolName,
  BOT_ORIGIN_PREFIX,
} from "./core/bots/definitions/bot.js";
export type {
  BotDef,
  BotSpec,
  BotSession,
  BotCli,
  BotConfig,
  BotTool,
  ToolOptions,
  ChannelMessage,
} from "./core/bots/definitions/bot.js";
export {
  defineChannel,
  type ChannelBot,
  type ChannelDef,
  type ChannelOverrides,
  type ChannelSpec,
} from "./core/bots/definitions/channel.js";
export { renderBotPrompt } from "./core/bots/services/bot-prompt.js";
export type {
  BotPrompt,
  BotPromptInput,
} from "./core/bots/services/bot-prompt.js";
export {
  defineDynamicBotTemplate,
  instantiateDynamicBot,
} from "./core/bots/definitions/dynamic-bot.js";
export type {
  DynamicBotTemplateSpec,
  DynamicBotTemplateDef,
} from "./core/bots/definitions/dynamic-bot.js";
export { DynamicBotRegistry } from "./core/bots/services/dynamic-bot-registry.js";
export { DynamicBotError } from "./core/bots/errors/bot-errors.js";
export {
  defineSessionType,
  fillPrompt,
  SessionModel,
  SessionEffort,
  SessionPermissionMode,
  SessionOptions,
  SessionTypeSettings,
} from "./core/sessions/definitions/session-type.js";
export type {
  SessionTypeSpec,
  SessionTypeDef,
  SessionEnd,
  SessionTag,
} from "./core/sessions/definitions/session-type.js";
export { SessionTypeRegistry } from "./core/sessions/services/session-type-registry.js";
export { SessionTypeError } from "./core/sessions/errors/session-errors.js";
export type { SessionTypeRefusal } from "./core/sessions/errors/session-errors.js";
export type {
  SessionTypeView,
  SessionTypeSettingsView,
} from "./core/sessions/services/session-type-registry.js";
export {
  SessionLauncher,
  SESSION_MCP_SERVER,
  sessionCommand,
} from "./core/sessions/services/session-launcher.js";
export {
  runAgentSessionHandler,
  readSessionTitleHandler,
} from "./core/sessions/handlers/session-handlers.js";
export type {
  SessionLauncherOptions,
  SessionTitles,
  RunAgentSessionOptions,
} from "./core/sessions/services/session-launcher.js";
export { executeCliCommandHandler } from "./core/runs/handlers/execute-cli-command.js";
export { reopenRunHandler } from "./core/runs/handlers/reopen-run.js";
export {
  foldRuns,
  newestRuns,
  runProjection,
} from "./core/runs/projections/run-list.js";
export {
  chatProjection,
  channelSnapshots,
} from "./core/bots/projections/chat-projection.js";
export type { Chats } from "./core/bots/projections/chat-projection.js";
export type {
  RunList,
  RunSummary,
  RunListCommand,
  RunListStatus,
} from "./core/runs/projections/run-list.js";
export type { DynamicBotInstance } from "./core/bots/services/dynamic-bot-registry.js";
export type { DynamicBotRefusal } from "./core/bots/errors/bot-errors.js";
export {
  channelHandlers,
  createDynamicBotHandler,
  openChannelHandler,
  postBotMessageHandler,
  sendBotReplyHandler,
  sendChannelMessageHandler,
  stopChannelHandler,
  resetChannelSessionHandler,
  setThreadDirectoryHandler,
  updateBotSettingsHandler,
  updateDynamicBotHandler,
} from "./core/bots/handlers/chat-handlers.js";
export {
  defineWorkflow,
  describeWorkflow,
} from "./core/workflows/definitions/workflow.js";
export type {
  BotStageSpec,
  StageSpec,
  PartSpec,
  StartedWorkflow,
  StartWorkflowOptions,
  WorkflowDef,
  WorkflowDescription,
  WorkflowInfo,
  WorkflowPart,
  WorkflowSpec,
  WorkflowStage,
} from "./core/workflows/definitions/workflow.js";
export { foldChannel } from "./core/bots/projections/channel-fold.js";
export { ChannelBoard } from "./core/bots/services/channel-board.js";
export type {
  ChannelState,
  ChannelMap,
} from "./core/bots/projections/channel-fold.js";
export type {
  BotSessionEntry,
  BotSessionMap,
} from "./core/bots/projections/bot-sessions.js";
export type { ChannelBoardOptions } from "./core/bots/services/channel-board.js";
export { BotSessionHost } from "./core/bots/services/bot-session-host.js";
export type {
  BotSessionHostOptions,
  BotSessionLog,
  BotSessionChannels,
  RunningSession,
} from "./core/bots/services/bot-session-host.js";
export { ChatService } from "./core/bots/services/chat-service.js";
export type {
  ChatServiceOptions,
  ChannelSummary,
  ChannelStatus,
  ChannelWaitOptions,
  ChannelWaitResult,
  ChatSessions,
  ChatRuns,
  ChatUpload,
  BotSessionOf,
} from "./core/bots/services/chat-service.js";
export type { BotToolResult } from "./core/eventsourcing/services/send-command.js";
export { UiHost, resolveUiEntrypoint } from "./adapters/http/ui/ui-host.js";
export type {
  UiHostOptions,
  ServedUi,
  ResolvedUiEntrypoint,
} from "./adapters/http/ui/ui-host.js";
export { storeRoutes } from "./adapters/http/express/store-routes.js";
export type {
  ServedStore,
  StoreRoutesOptions,
} from "./adapters/http/express/store-routes.js";
export { MemorySignals } from "./core/runs/services/memory-signals.js";
export type { Signals } from "./core/runs/ports/signals.js";
export type { Timers } from "./core/runs/ports/timers.js";
export type {
  RouterState,
  StoredRouterState,
  StoredCommand,
  StoredInstance,
} from "./core/runs/ports/router-state.js";
export type { UiEntry } from "./core/config/services/config.js";
export type { StatusBarStyle } from "./shared/served-ui.js";
export { cron } from "./core/runs/definitions/cron.js";
export type { CronTrigger } from "./core/runs/definitions/cron.js";
export { parseCron, CronSchedule } from "./core/runs/services/cron-schedule.js";
export { CronParseError } from "./core/runs/errors/run-errors.js";
export type {
  SessionHealth,
  SessionStatus,
  ReopenRefusal,
  SessionReopens,
  SessionTerminals,
  TerminalHost,
} from "./core/runs/services/terminals.js";
export type {
  RunLogEntry,
  RunLogQuery,
  RunLogPage,
} from "./core/runs/ports/run-log.js";
export { RunLogRecorder } from "./core/runs/services/run-log-recorder.js";
export type { RunLogRecorderOptions } from "./core/runs/services/run-log-recorder.js";
export type { RunLogSink, RunLogReads } from "./core/runs/ports/run-log.js";
export { sh, shellQuote, type ShellValue } from "./shared/shell-quote.js";
export type {
  ProcessHost,
  ProcessHandle,
  ProcessSpec,
} from "./core/runs/ports/processes.js";
export { RunService } from "./core/runs/services/run-service.js";
export type {
  RunServiceOptions,
  CompletedRun,
  WaitOptions,
  WaitResult,
  RunOutcome,
} from "./core/runs/services/run-service.js";
export {
  UnknownRun,
  UnregisteredRunType,
  RunAlreadyTerminal,
  CommandNotRunning,
  CompletionValidationError,
  UnknownProcessManager,
} from "./core/runs/errors/run-errors.js";
export {
  UnknownBot,
  UnknownChannel,
  UnknownTool,
  NotABotSession,
  NotSubscribed,
  UnknownMessage,
  ToolInputError,
  UnknownAttachment,
  UploadRefused,
} from "./core/bots/errors/bot-errors.js";
export {
  UnknownPlugin,
  PluginSettingsRefused,
  UnknownFieldOptions,
  PluginNotConfigured,
} from "./core/plugins/errors/plugin-errors.js";
export type { PluginSettingsRefusal } from "./core/plugins/errors/plugin-errors.js";

export type {
  Attachment,
  BotAttachment,
} from "./core/bots/definitions/attachment.js";
export type { BotChannelMessage } from "./core/bots/definitions/bot.js";
export {
  BOT_AVATAR_IDS,
  type BotAvatarId,
} from "./core/bots/definitions/bot-avatars.js";

export type { UploadOptions } from "./core/bots/definitions/attachment.js";

export type {
  AttachmentWriter,
  AttachmentSource,
} from "./core/bots/ports/attachments.js";
export { AttachmentUrls } from "./core/bots/services/attachment-urls.js";
