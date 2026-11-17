export { reason, StelisClient, StelisError } from "./client.js";
export type {
  SendOptions,
  StelisClientOptions,
  StelisListener,
  StelisSnapshot,
  TerminalRun,
  TerminalsListener,
} from "./client.js";
export { DEFAULT_STELIS_URL, StelisProvider, useStelisClient } from "./provider.js";
export type { StelisProviderProps } from "./provider.js";
export { createStore, useShallow } from "./store.js";
export type { CommandStatus, StoreApi, StoreCommands, StoreSpec } from "./store.js";
export type { OpenStore, StoreClient } from "../core/events/store-client.js";

export { Chat } from "./chat.js";
export type {
  ChatProps,
  ChatBot,
  ChatWidgetProps,
  ChatEntry,
  ChatToolCall,
  ChatLabels,
} from "./chat.js";

export { SessionTerminal } from "./terminal.js";
export type { SessionTerminalProps, TerminalProps } from "./terminal.js";

export type { Envelope, EventKind, PendingEvent, EventDef } from "../core/events/event.js";
export type {
  CommandDef,
  CommandOutcome,
  CommandReceipt,
  PendingCommand,
} from "../core/events/command.js";
export { isReservedEventName } from "../core/events/event.js";
export { foldRun, isTerminal } from "../core/runs/run-fold.js";
export type { RunMap, RunState, RunStatus, WarningHook } from "../core/runs/run-fold.js";
export { plainText } from "../shared/plain-text.js";
export type { RunView } from "../core/runs/run-view.js";
export { BOT_SESSION_RUN_TYPE, STEP_RUN_TYPE } from "../core/system/stelis-runs.js";
export * from "../core/system/stelis-events.js";

export type { Attachment, BotAttachment } from "../core/bots/attachment.js";
export type { BotChatMessage } from "../core/bots/bot.js";
