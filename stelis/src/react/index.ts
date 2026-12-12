export { reason, StelisClient, StelisError } from "./client.js";
export type {
  SendOptions,
  StelisClientOptions,
  StelisListener,
  StelisSnapshot,
  StelisToken,
  TerminalRun,
  TerminalsListener,
} from "./client.js";
export {
  DEFAULT_STELIS_URL,
  StelisProvider,
  useStelisClient,
} from "./provider.js";
export type { StelisProviderProps } from "./provider.js";
export { createStore, useShallow } from "./store.js";
export type {
  CommandStatus,
  StoreApi,
  StoreCommands,
  StoreSpec,
} from "./store.js";
export type {
  OpenStore,
  StoreClient,
} from "../core/eventsourcing/ports/store-client.js";

export { Squishmoji } from "./squishmoji/squishmoji.js";
export type { SquishmojiProps } from "./squishmoji/squishmoji.js";
export type { SquishExpression, SquishShape } from "./squishmoji/catalog.js";

export { Chat, ChatConversation } from "./chat.js";
export { Comments } from "./chat-comments.js";
export type { CommentsProps } from "./chat-comments.js";
export { ChatBotForm } from "./chat-bot-form.js";
export type { ChatBotFormProps } from "./chat-bot-form.js";
export { useChats } from "./chats.js";
export type { Chats } from "../core/bots/projections/chat-projection.js";
export { botAvatar } from "./chat-bot-avatars.js";
export type { ChatSquishmoji } from "./chat-bot-avatars.js";
export type { BotAvatarId } from "../core/bots/definitions/bot-avatars.js";
export type {
  ChatConversationHandle,
  ChatConversationProps,
  ChatWork,
  ChatProps,
  ChatBot,
  ChatShown,
  ChatWidgetProps,
  ChatEntry,
  ChatToolCall,
  ChatLabels,
} from "./chat.js";

export { stepLineLabels, stepLineView } from "./step-line.js";
export type { StepLineLabels, StepLineView } from "./step-line.js";
export type { StepLine } from "../core/runs/projections/step-line.js";

export { SessionTerminal } from "./terminal.js";
export type { SessionTerminalProps, TerminalProps } from "./terminal.js";

export type {
  Envelope,
  EventKind,
  PendingEvent,
  EventDef,
} from "../core/eventsourcing/definitions/event.js";
export type {
  CommandDef,
  CommandOutcome,
  CommandReceipt,
  PendingCommand,
} from "../core/eventsourcing/definitions/command.js";
export { isReservedEventName } from "../core/eventsourcing/definitions/event.js";
export { foldRun, isTerminal } from "../core/runs/projections/run-fold.js";
export type {
  RunMap,
  RunState,
  RunStatus,
  WarningHook,
} from "../core/runs/projections/run-fold.js";
export { plainText } from "../shared/plain-text.js";
export type { RunView } from "../core/runs/projections/run-view.js";
export {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../core/system/definitions/stelis-runs.js";
export * from "../core/system/events/stelis-events.js";
export * from "../core/system/commands/stelis-commands.js";

export type {
  Attachment,
  BotAttachment,
} from "../core/bots/definitions/attachment.js";
export type { BotChannelMessage } from "../core/bots/definitions/bot.js";
