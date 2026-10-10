import { fieldOptionsLabels, type FieldOptionsLabels } from "./chat-field-options.js";
import {
  LogsIcon,
  MessageSquareTextIcon,
  PaperclipIcon,
  PlusIcon,
  SettingsIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import type { Attachment } from "../bots/attachment.js";
import { ChatAttachment } from "./chat-attachment.js";
import { ChatShadow } from "./chat-shadow.js";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog.js";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip.js";
import { Button } from "./ui/button.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { Textarea } from "./ui/textarea.js";
import { useStelisClient } from "./provider.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { SessionMenu, TerminalIcon, useRuns } from "./chat-session.js";
import { useChatSessions } from "./chat-sessions.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import { useChatStatus } from "./chat-status.js";
import { useDynamicChatBots } from "./dynamic-chat-bots.js";
import { ChatCreateBot } from "./chat-create-bot.js";
import { ChatTriggers } from "./chat-triggers.js";
import { ChatMonitoring, monitoringLabels, type MonitoringLabels } from "./chat-monitoring.js";
import {
  ChatPluginSettings,
  pluginNeedsSettings,
  pluginSettingsLabels,
  usePluginList,
  type PluginSettingsLabels,
} from "./chat-plugin-settings.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { reason } from "../client/http.js";

export interface ChatEntry {
  id: string;
  from: "user" | "bot" | "system";
  text: string;
  notice?: "session-finished";
  attachments?: Attachment[];
  /** Localized system notice, rendered using the corresponding chat label. */
  status?: "failed";
  /** The bot session that sent this message, offered for attaching or reopening. */
  runId?: string;
}

export interface ChatLabels extends PluginSettingsLabels, FieldOptionsLabels, MonitoringLabels {
  chat: string;
  settings: string;
  navigation: string;
  botAvatar: string;
  editBot: string;
  editBotHelp: string;
  botProfile: string;
  cliCommands: string;
  saveBot: string;
  savingBot: string;
  editBotFailed: string;
  newSessionPrompt: string;
  newSessionPerMessage: string;
  reuseSessionHelp: string;
  reuseSessionMinutes: string;
  invalidReuseMinutes: string;
  botPromptHelp: string;
  stateVariables: string;
  stateVariablesHelp: string;
  pendingMessagesPreview: string;
  recentMessagesPreview: string;
  historyPreview: string;
  noStateVariables: string;
  commandPreview: string;
  commandPreviewFailed: string;
  newSessionCommand: string;
  reopenedSessionCommand: string;
  commandDirectory: string;
  triggers: string;
  addTrigger: string;
  triggerMenu: string;
  editTrigger: string;
  doneEditingTrigger: string;
  cancelTrigger: string;
  deleteTrigger: string;
  triggerOn: string;
  triggerEvents: string;
  triggerCommands: string;
  noTriggers: string;
  noTriggerTypes: string;
  invalidTrigger: string;
  addTriggerManually: string;
  addTriggerFromTemplate: string;
  triggerFilterField: string;
  triggerFilterValue: string;
  removeTriggerFilter: string;
  removeTriggerAction: string;
  addToTrigger: string;
  triggerAddWhere: string;
  triggerAddAnd: string;
  triggerAddMessage: string;
  triggerAddDispatch: string;
  searchChoices: string;
  invalidTriggerFilter: string;
  triggerAction: string;
  triggerCommand: string;
  invalidTriggerCommand: string;
  triggerKindEvent: string;
  triggerKindCommand: string;
  unnamedBot: string;
  triggerWhere: string;
  triggerIs: string;
  triggerIsOneOf: string;
  triggerAnd: string;
  triggerOr: string;
  triggerMessageBot: string;
  triggerDispatch: string;
  triggerWith: string;
  triggerBot: string;
  saveTriggers: string;
  savingTriggers: string;
  discardTriggers: string;
  triggersAfterSave: string;

  newBot: string;
  createBot: string;
  creatingBot: string;
  cancelCreateBot: string;
  botName: string;
  botTemplate: string;
  createBotHelp: string;
  optionalBotSetting: string;
  botSettingJson: string;
  moreSettingOptions: string;
  invalidConfigJson: string;
  checkBotSettings: string;
  botNameRequired: string;
  createBotFailed: string;
  botTemplatesFailed: string;
  retryBotTemplates: string;

  loading: string;
  thinking: string;
  idle: string;
  failed: string;
  terminal: string;
  closeTerminal: string;
  session: string;
  botSession: string;
  step: string;
  running: string;
  waiting: string;
  awaitingReply: string;
  queued: string;
  interrupt: string;
  exited: string;
  sessionRunning: string;
  sessionsRunning: string;
  sessionWaiting: string;
  sessionsWaiting: string;
  sessionFinished: string;
  sessionsFinished: string;
  sessionDetails: string;
  sessionOptions: string;
  watchSession: string;
  attachSession: string;
  reopenSession: string;
  close: string;
  open: string;
  unread: string;
  message: string;
  send: string;
  addToMessage: string;
  attachFiles: string;
  removeFile: string;
  viewImage: string;
  closeImage: string;
  bots: string;
  searchBots: string;
  noBots: string;
  noMatches: string;
  resizeBots: string;
  back: string;
}

const defaultLabels: ChatLabels = {
  chat: "Chat",
  settings: "Settings",
  ...pluginSettingsLabels,
  ...fieldOptionsLabels,
  ...monitoringLabels,
  navigation: "Stelis",
  botAvatar: "Avatar",
  editBot: "Settings",
  editBotHelp: "Update the avatar, prompts, and settings for this bot.",
  botProfile: "Bot profile",
  cliCommands: "CLI commands",
  saveBot: "Save changes",
  savingBot: "Saving…",
  editBotFailed: "Could not save the bot. Try again.",
  newSessionPrompt: "New session prompt",
  newSessionPerMessage: "New session per message",
  reuseSessionHelp:
    "Continue the previous session when the next message arrives within this many minutes of the last one. Otherwise start a new session.",
  reuseSessionMinutes: "Minutes",
  invalidReuseMinutes: "Enter a number of minutes greater than zero.",

  botPromptHelp: "Use {{fieldName}} to insert a state field, such as {{pendingMessages}}.",
  stateVariables: "Variables",
  stateVariablesHelp:
    "Use {{variableName}} in the prompt to insert one of the variables below. Values are resolved when a session starts.",
  pendingMessagesPreview: "<user messages waiting for this session>",
  recentMessagesPreview: "<chat messages from the last {window}>",
  historyPreview: "<chat history>",
  noStateVariables: "This template does not define state variables.",
  commandPreview: "Commands",
  commandPreviewFailed: "Could not generate commands.",
  newSessionCommand: "CLI command executed on new session",
  reopenedSessionCommand: "CLI command executed on reused session",
  commandDirectory: "Working directory",
  triggers: "Triggers",
  addTrigger: "Add trigger",
  triggerMenu: "Trigger menu",
  editTrigger: "Edit",
  doneEditingTrigger: "Done",
  cancelTrigger: "Cancel",
  deleteTrigger: "Delete",
  triggerOn: "On",
  triggerEvents: "Events",
  triggerCommands: "Commands",
  noTriggers: "No triggers yet.",
  noTriggerTypes: "This server declares no events or commands to react to.",
  invalidTrigger: "Each trigger needs a type and a command to dispatch.",
  addTriggerManually: "Add manually",
  addTriggerFromTemplate: "From templates",
  triggerFilterField: "Field",
  triggerFilterValue: "Value",
  removeTriggerFilter: "Remove filter",
  removeTriggerAction: "Remove action",
  addToTrigger: "Add to trigger",
  triggerAddWhere: "where…",
  triggerAddAnd: "and…",
  triggerAddMessage: "then send a message to",
  triggerAddDispatch: "then dispatch command",
  searchChoices: "Search…",
  invalidTriggerFilter: "Each filter needs a field and a value.",
  triggerAction: "Action",
  triggerCommand: "Command",
  invalidTriggerCommand: "Each required command field needs a value.",
  triggerKindEvent: "event",
  triggerKindCommand: "command",
  unnamedBot: "this bot",
  triggerWhere: "where",
  triggerIs: "is",
  triggerIsOneOf: "is one of",
  triggerAnd: "and",
  triggerOr: "or",
  triggerMessageBot: "send a message to",
  triggerDispatch: "dispatch command",
  triggerWith: "with",
  triggerBot: "Bot",
  saveTriggers: "Save changes",
  savingTriggers: "Saving…",
  discardTriggers: "Discard changes",
  triggersAfterSave: "Save the bot first, then add its triggers here.",

  newBot: "New bot",
  createBot: "Create bot",
  creatingBot: "Creating…",
  cancelCreateBot: "Cancel",
  botName: "Bot",
  botTemplate: "Template",
  createBotHelp: "Choose a template and settings for your new bot.",
  optionalBotSetting: "optional",
  botSettingJson: "JSON value",
  moreSettingOptions: "and {count} more",
  invalidConfigJson: "Enter a valid JSON value.",
  checkBotSettings: "Check the highlighted settings.",
  botNameRequired: "Enter a bot name.",
  createBotFailed: "Could not create the bot. Try again.",
  botTemplatesFailed: "Could not load bot templates.",
  retryBotTemplates: "Retry",

  loading: "loading…",
  thinking: "thinking…",
  idle: "idle",
  failed: "The bot could not finish. Send a message to try again.",
  terminal: "terminal",
  close: "close chat",
  open: "open chat",
  unread: "unread",
  closeTerminal: "close terminal",
  viewImage: "View image",
  closeImage: "Close image",
  session: "Session",
  botSession: "Bot session",
  step: "step",
  running: "running",
  waiting: "waiting",
  exited: "exited",
  sessionDetails: "Session details",
  sessionOptions: "Session options",
  watchSession: "Watch session",
  attachSession: "Attach to session",
  reopenSession: "Reopen session",
  awaitingReply: "Waiting for your reply",
  queued: "queued until the bot finishes",
  interrupt: "interrupt",
  sessionRunning: "session running",
  sessionsRunning: "sessions running",
  sessionWaiting: "session waiting",
  sessionsWaiting: "sessions waiting",
  sessionFinished: "session finished",
  sessionsFinished: "sessions finished",
  message: "Message the bot…",
  send: "send",
  addToMessage: "Add to message",
  attachFiles: "Attach file",
  removeFile: "Remove file",
  bots: "Bots",
  searchBots: "Search bots",
  noBots: "No bots available.",
  noMatches: "No bots found.",
  resizeBots: "Resize bots panel",
  back: "Back",
};

export interface ChatBot {
  bot: string;
  chatId?: string;
  entries: readonly ChatEntry[];
  catchingUp: boolean;
  thinking?: boolean;
  title?: string;
  /** Image URL for the bot list and conversation header. Defaults to initials. */
  avatar?: string;
  emptyMessage?: string;
  labels?: Partial<ChatLabels>;
  /** Override chat creation for apps that reuse a shared conversation. */
  openChat?(): Promise<string>;
  onWatch?(): void;
  /** The run doing this bot's work. Offered beside the thinking dots once it is available. */
  terminalRunId?: string;
  /** A controlled draft lets app actions prepare a message. */
  draft?: string;
  onDraftChange?(draft: string): void;
  suggestions?: readonly { label: string; content: string }[];
  sendError?: string;
  readStoragePrefix?: string;
}

export interface ChatWidgetProps {
  /** Discover saved dynamic bots and offer creation from the server's templates. */
  dynamicBots?: boolean;
  suggestions?: ChatBot["suggestions"];
  emptyMessage?: string;
  sendError?: string;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  labels?: Partial<ChatLabels>;
}

/** Discover saved bots with dynamicBots, or supply props for one or more bots. */
export type ChatProps = ChatWidgetProps &
  (ChatBot | { bots: readonly ChatBot[] } | { dynamicBots: true });

type Screen = "chat" | "triggers" | "monitoring" | "settings";
type SettingsSection = "plugins";

/** Chat includes its own styles and isolates all content in a shadow root. */
export function Chat(props: ChatProps) {
  return (
    <ChatShadow>
      <ChatWidget {...props} />
    </ChatShadow>
  );
}

function ChatWidget(props: ChatProps) {
  const configuredBots = "bots" in props ? props.bots : "bot" in props ? [props] : [];
  const labels = { ...defaultLabels, ...props.labels };
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const dynamic = useDynamicChatBots(props.dynamicBots === true, open);
  const bots = [
    ...configuredBots,
    ...dynamic.bots.filter((bot) => !configuredBots.some((entry) => entry.bot === bot.bot)),
  ];
  const [screen, setScreen] = useState<Screen>("chat");
  const screens = (
    [
      ["chat", labels.chat, MessageSquareTextIcon],
      ["triggers", labels.triggers, ZapIcon],
      ["monitoring", labels.monitoring, LogsIcon],
      ["settings", labels.settings, SettingsIcon],
    ] satisfies [Screen, string, LucideIcon][]
  ).filter(([key]) => key !== "triggers" || props.dynamicBots);
  const [section, setSection] = useState<SettingsSection>("plugins");
  const sections: [SettingsSection, string][] = [["plugins", labels.plugins]];
  const pluginList = usePluginList(open);
  const attention = pluginList.plugins?.filter(pluginNeedsSettings).length ?? 0;
  const [plugin, setPlugin] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DynamicBotInstance>();
  const [selected, setSelected] = useState<string>();
  const current = bots.find((bot) => bot.bot === selected) ?? bots[0];
  const active = creating || editing ? undefined : current;
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const openedFromLauncher = useRef(false);
  const [unreadByBot, setUnreadByBot] = useState<Record<string, number>>({});
  const reportUnread = useCallback((bot: string, unread: number) => {
    setUnreadByBot((previous) =>
      previous[bot] === unread ? previous : { ...previous, [bot]: unread },
    );
  }, []);
  const unread = bots.reduce((total, bot) => total + (unreadByBot[bot.bot] ?? 0), 0);
  const setOpen = (value: boolean) => {
    openedFromLauncher.current = value;
    setLocalOpen(value);
    props.onOpenChange?.(value);
  };
  useEffect(() => {
    if (!open) {
      setScreen("chat");
      setSection("plugins");
      setPlugin(undefined);
      setSelected(undefined);
      setCreating(false);
      setEditing(undefined);
    }
  }, [open]);
  // App actions such as "edit this recipe" open their prepared message directly.
  const preparedBot = "bot" in props && props.draft?.trim() ? props : undefined;
  const preparedName = preparedBot?.bot;
  const preparedDraft = preparedBot?.draft;
  useEffect(() => {
    if (open && preparedName !== undefined && !openedFromLauncher.current) {
      setScreen("chat");
      setSelected(preparedName);
    }
    openedFromLauncher.current = false;
  }, [open, preparedName, preparedDraft]);
  useEffect(() => {
    if (open) {
      const target =
        panel.current?.querySelector<HTMLElement>(
          screen === "chat"
            ? creating || editing
              ? ".stelis-chat-create input"
              : active === undefined
                ? ".stelis-chat-bot-row, .stelis-chat-new-bot"
                : "textarea"
            : {
                settings: ".stelis-chat-settings-section[aria-current]",
                triggers: ".stelis-chat-triggers-page button:not([disabled])",
                monitoring: ".stelis-chat-monitoring-filter[aria-current]",
              }[screen],
        ) ?? panel.current?.querySelector<HTMLElement>("button");
      target?.focus();
    }
  }, [open, active?.bot, creating, editing, screen, workspace]);

  const title =
    screen === "chat"
      ? (active?.title ?? active?.bot ?? labels.bots)
      : screens.find(([key]) => key === screen)![1];

  return (
    <TooltipProvider>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          ref={panel}
          finalFocus={launcher}
          className="stelis-chat-panel"
          aria-label={title}
        >
          <DialogTitle render={<span className="st:sr-only" />}>{title}</DialogTitle>
          <nav className="stelis-chat-navigation" aria-label={labels.navigation}>
            {screens.map(([key, label, Icon]) => {
              const badge = key === "settings" ? attention : 0;
              return (
                <Tooltip key={key}>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label={
                          badge > 0 ? `${label}, ${badge} ${labels.pluginsNeedingSettings}` : label
                        }
                        aria-current={screen === key ? "page" : undefined}
                        onClick={() => setScreen(key)}
                      />
                    }
                  >
                    <Icon strokeWidth={1.7} aria-hidden="true" />
                    {badge > 0 ? <span className="stelis-chat-attention" /> : null}
                  </TooltipTrigger>
                  <TooltipContent side="right">{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </nav>
          <div className="stelis-chat-screen" hidden={screen !== "chat"}>
            <aside className="stelis-chat-sidebar" aria-label={labels.bots}>
              <ChatResizeHandle label={labels.resizeBots} />
              <header className="stelis-chat-header stelis-chat-list-header">
                <strong>{labels.bots}</strong>
                {props.dynamicBots && dynamic.templates.length > 0 ? (
                  <Button
                    variant="ghost"
                    type="button"
                    className="stelis-chat-new-bot"
                    aria-label={labels.newBot}
                    title={labels.newBot}
                    onClick={() => {
                      setCreating(true);
                      setEditing(undefined);
                      setSelected(undefined);
                    }}
                  >
                    <PlusIcon strokeWidth={1.7} aria-hidden="true" />
                  </Button>
                ) : null}
              </header>
              {props.dynamicBots && dynamic.error ? (
                <div className="stelis-chat-discovery-error" role="alert">
                  <p>{labels.botTemplatesFailed}</p>
                  <Button variant="ghost" type="button" onClick={dynamic.retry}>
                    {labels.retryBotTemplates}
                  </Button>
                </div>
              ) : null}
              <div ref={setSidebar} className="stelis-chat-bots" />
              {bots.length === 0 ? (
                <p className="stelis-chat-empty" role="status">
                  {props.dynamicBots && dynamic.loading ? labels.loading : labels.noBots}
                </p>
              ) : null}
            </aside>
            <div ref={setWorkspace} className="stelis-chat-workspace">
              {creating || editing ? (
                <ChatCreateBot
                  key={editing?.id ?? "create"}
                  instance={editing}
                  templates={dynamic.templates}
                  registry={dynamic.registry}
                  triggers={dynamic.triggers}
                  instances={dynamic.editable}
                  labels={labels}
                  onCancel={() => {
                    setCreating(false);
                    setEditing(undefined);
                  }}
                  onClose={() => setOpen(false)}
                  onSaved={(instance) => {
                    dynamic.saved(instance);
                    setCreating(false);
                    setEditing(undefined);
                    setSelected(instance.id);
                  }}
                  onTriggersSaved={dynamic.triggersSaved}
                />
              ) : active === undefined ? (
                <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-empty">
                  <ChatCloseButton label={labels.close} onClick={() => setOpen(false)} />
                </header>
              ) : null}
            </div>
          </div>
          {props.dynamicBots ? (
            <ChatPage
              title={labels.triggers}
              hidden={screen !== "triggers"}
              closeLabel={labels.close}
              onClose={() => setOpen(false)}
            >
              <ChatTriggers
                triggers={dynamic.triggers}
                instances={dynamic.editable}
                registry={dynamic.registry}
                loading={dynamic.loading}
                labels={labels}
                onSaved={dynamic.triggersSaved}
              />
            </ChatPage>
          ) : null}
          {screen === "monitoring" ? (
            <ChatMonitoring labels={labels} onClose={() => setOpen(false)} />
          ) : null}
          {screen === "settings" ? (
            <div className="stelis-chat-screen stelis-chat-settings">
              <aside className="stelis-chat-sidebar" aria-label={labels.settings}>
                <ChatResizeHandle label={labels.resizeBots} />
                <header className="stelis-chat-header stelis-chat-list-header">
                  <strong>{labels.settings}</strong>
                </header>
                <nav className="stelis-chat-bots" aria-label={labels.settings}>
                  {sections.map(([key, label]) => (
                    <Button
                      key={key}
                      variant="ghost"
                      type="button"
                      className="stelis-chat-bot-row stelis-chat-settings-section"
                      aria-current={section === key ? "true" : undefined}
                      onClick={() => {
                        setSection(key);
                        setPlugin(undefined);
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </nav>
              </aside>
              <div className="stelis-chat-workspace">
                <header className="stelis-chat-header stelis-chat-toolbar">
                  {plugin ? (
                    <ChatBackButton label={labels.back} onClick={() => setPlugin(undefined)} />
                  ) : null}
                  <div className="stelis-chat-title">
                    <strong>
                      {sections.find(([key]) => key === section)?.[1]}
                      {plugin ? ` › ${plugin}` : ""}
                    </strong>
                  </div>
                  <ChatCloseButton label={labels.close} onClick={() => setOpen(false)} />
                </header>
                <ChatPluginSettings
                  list={pluginList}
                  labels={labels}
                  selected={plugin}
                  onSelect={setPlugin}
                />
              </div>
            </div>
          ) : null}
        </DialogContent>
        <DialogTrigger
          ref={launcher}
          className="stelis-chat-launcher"
          aria-label={
            open
              ? labels.close
              : `${labels.open}${unread > 0 ? `, ${unread} ${labels.unread}` : ""}`
          }
          aria-expanded={open}
        >
          <svg
            viewBox="0 0 24 24"
            width="28"
            height="28"
            fill="currentColor"
            aria-hidden="true"
            focusable="false"
          >
            {/* Material Icons: FilterVintage. */}
            <path d="M18.7 12.4c-.28-.16-.57-.29-.86-.4.29-.11.58-.24.86-.4 1.92-1.11 2.99-3.12 3-5.19-1.79-1.03-4.07-1.11-6 0-.28.16-.54.35-.78.54.05-.31.08-.63.08-.95 0-2.22-1.21-4.15-3-5.19C10.21 1.85 9 3.78 9 6c0 .32.03.64.08.95-.24-.2-.5-.39-.78-.55-1.92-1.11-4.2-1.03-6 0 0 2.07 1.07 4.08 3 5.19.28.16.57.29.86.4-.29.11-.58.24-.86.4-1.92 1.11-2.99 3.12-3 5.19 1.79 1.03 4.07 1.11 6 0 .28-.16.54-.35.78-.54-.05.32-.08.64-.08.96 0 2.22 1.21 4.15 3 5.19 1.79-1.04 3-2.97 3-5.19 0-.32-.03-.64-.08-.95q.36.3.78.54c1.92 1.11 4.2 1.03 6 0-.01-2.07-1.08-4.08-3-5.19M12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4" />
          </svg>
          {!open && unread > 0 ? (
            <span className="stelis-chat-badge">{unread > 99 ? "99+" : unread}</span>
          ) : null}
        </DialogTrigger>
        {bots.map((bot) => (
          <BotChat
            key={bot.bot}
            {...bot}
            suggestions={bot.suggestions ?? props.suggestions}
            emptyMessage={bot.emptyMessage ?? props.emptyMessage}
            sendError={bot.sendError ?? props.sendError}
            labels={{ ...props.labels, ...bot.labels }}
            visible={open && screen === "chat" && active?.bot === bot.bot}
            selected={!creating && current?.bot === bot.bot}
            workspace={workspace}
            sidebar={sidebar}
            onSelect={() => {
              setCreating(false);
              setEditing(undefined);
              setSelected(bot.bot);
            }}
            onEdit={
              dynamic.editable[bot.bot] ? () => setEditing(dynamic.editable[bot.bot]) : undefined
            }
            onClose={() => setOpen(false)}
            onUnreadChange={reportUnread}
          />
        ))}
      </Dialog>
    </TooltipProvider>
  );
}

function ChatPage({
  title,
  hidden,
  closeLabel,
  onClose,
  children,
}: {
  title: string;
  hidden: boolean;
  closeLabel: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <section className="stelis-chat-page" aria-label={title} hidden={hidden}>
      <header className="stelis-chat-header">
        <strong>{title}</strong>
        <ChatCloseButton label={closeLabel} onClick={onClose} />
      </header>
      {children}
    </section>
  );
}

interface BotChatProps extends ChatBot {
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  sidebar: HTMLDivElement | null;
  onEdit?(): void;
  onSelect(): void;
  onClose(): void;
  onUnreadChange(bot: string, unread: number): void;
}

// Keep each bot mounted while navigating so drafts and pending requests stay with it.
function BotChat({
  bot,
  chatId: projectedChatId,
  entries: projectedEntries,
  catchingUp,
  thinking: running = false,
  title = bot,
  avatar,
  emptyMessage = "Message the bot to start a conversation.",
  labels: overrides,
  openChat: createChat,
  onWatch,
  terminalRunId,
  draft: controlledDraft,
  onDraftChange,
  suggestions = [],
  sendError,
  readStoragePrefix = `stelis.chat.${bot}.read`,
  visible,
  selected,
  workspace,
  sidebar,
  onEdit,
  onSelect,
  onClose,
  onUnreadChange,
}: BotChatProps) {
  const entries = projectedEntries.filter(
    (entry) =>
      entry.from !== "bot" || entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0,
  );
  const bubbleClass = (entry: ChatEntry) =>
    `stelis-chat-bubble ${entry.from}${entry.notice === "session-finished" ? " stelis-chat-completion" : ""}`;
  const client = useStelisClient();
  const labels = { ...defaultLabels, ...overrides };
  const entryText = (entry?: ChatEntry) =>
    entry?.status === "failed" ? labels.failed : entry?.text;
  const [localDraft, setLocalDraft] = useState("");
  const draft = controlledDraft ?? localDraft;
  const setDraft = (value: string) => {
    setLocalDraft(value);
    onDraftChange?.(value);
  };
  const lock = useRef(false);
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const messages = useRef<HTMLDivElement>(null);
  // The chat this widget opened itself, until the log's fold catches up to it.
  const [opened, setOpened] = useState<string>();

  const chatId = opened ?? projectedChatId;
  const { thinking, awaitingReply, waitingRunIds, queued, runningRunId } = useChatStatus(
    chatId,
    running,
  );
  const workingRunId = terminalRunId ?? runningRunId;
  const sessions = useChatSessions(chatId);
  const workingCommand =
    workingRunId === undefined
      ? undefined
      : sessions.get(workingRunId)?.command?.replace(/\s+/g, " ").trim() || undefined;
  const [watching, setWatching] = useState<string>();
  const terminalTrigger = useRef<HTMLElement | null>(null);
  const watch = (runId: string, trigger: HTMLElement) => {
    terminalTrigger.current = trigger;
    setWatching(runId);
  };
  const runs = useRuns(
    visible &&
      (thinking || watching !== undefined || entries.some((entry) => entry.runId !== undefined)),
  );
  const live = (runId: string) => runs.get(runId)?.status === "running";
  const attachmentCards = (entry: ChatEntry) =>
    entry.attachments?.map((file) => (
      <ChatAttachment
        key={file.attachmentId}
        file={file}
        url={`${client.url}/api/chats/${encodeURIComponent(chatId ?? "")}/attachments/${encodeURIComponent(file.attachmentId)}`}
        size={fileSize(file.size)}
        labels={labels}
      />
    ));
  const firstQueued = entries.find((entry) => queued.has(entry.id))?.id;
  useEffect(() => {
    if (opened !== undefined && projectedChatId === opened) setOpened(undefined);
  }, [opened, projectedChatId]);
  const arrived = entries.filter((entry) => entry.from !== "user").length;

  // How far this browser has read, per chat, so a reload does not re-count.
  const [readVersion, setReadVersion] = useState(0);
  const read = useMemo(
    () =>
      chatId === undefined
        ? 0
        : Number(localStorage.getItem(`${readStoragePrefix}:${chatId}`) ?? 0),
    [chatId, readVersion, readStoragePrefix],
  );
  useEffect(() => {
    if (!visible || chatId === undefined || read >= arrived) return;
    localStorage.setItem(`${readStoragePrefix}:${chatId}`, String(arrived));
    setReadVersion((version) => version + 1);
  }, [visible, arrived, chatId, read, readStoragePrefix]);
  const unread = Math.max(0, arrived - read);
  useEffect(() => {
    onUnreadChange(bot, unread);
  }, [bot, unread, onUnreadChange]);

  // The dialog can mount its workspace after the bot becomes visible.
  useEffect(() => {
    if (visible) messages.current?.scrollTo({ top: messages.current.scrollHeight });
  }, [visible, workspace, entries.length, thinking]);

  const request = async <T,>(path: string, body?: unknown): Promise<T> => {
    const form = body instanceof FormData;
    const response = await fetch(`${client.url}${path}`, {
      method: "POST",
      headers: form ? undefined : { "content-type": "application/json" },
      body: form ? body : JSON.stringify(body ?? {}),
    });
    const json = (await response.json()) as T & { error?: { message: string } };
    if (!response.ok) throw new Error(json.error?.message ?? `${response.status}`);
    return json;
  };

  const failed = (err: unknown) => setError(reason(err));

  const openChat = async () => {
    const id = createChat
      ? await createChat()
      : (await request<{ chatId: string }>(`/api/bots/${encodeURIComponent(bot)}/chats`)).chatId;
    setOpened(id);
    return id;
  };

  const send = async () => {
    const content = draft.trim();
    if ((content === "" && files.length === 0) || lock.current || catchingUp) return;
    lock.current = true;
    setSending(true);
    try {
      const id = chatId ?? (await openChat());
      const body = files.length > 0 ? messageForm(content, files) : { content };
      await request(`/api/chats/${encodeURIComponent(id)}/messages`, body);
      setDraft("");
      setFiles([]);
      setError(undefined);
    } catch (err) {
      failed(err);
    } finally {
      lock.current = false;
      setSending(false);
    }
  };

  const interrupt = async () => {
    if (chatId === undefined) return;
    try {
      await request(`/api/chats/${encodeURIComponent(chatId)}/stop`);
      setError(undefined);
    } catch (err) {
      failed(err);
    }
  };

  const reopen = async (runId: string, trigger: HTMLElement) => {
    try {
      await request(`/api/runs/${encodeURIComponent(runId)}/reopen`);
      setError(undefined);
      watch(runId, trigger);
    } catch (err) {
      failed(err);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  // One precedence for what the bot is doing, so the row preview and the header
  // cannot disagree; they differ only in what they say when it is doing nothing.
  const activity = catchingUp
    ? labels.loading
    : awaitingReply
      ? labels.awaitingReply
      : thinking
        ? labels.thinking
        : undefined;

  const row =
    sidebar &&
    createPortal(
      <Button
        variant="ghost"
        className="stelis-chat-bot-row"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        <span className="stelis-chat-avatar" aria-hidden="true">
          {avatar ? <img src={avatar} alt="" /> : title.trim().slice(0, 2).toLocaleUpperCase()}
        </span>
        <span className="stelis-chat-bot-summary">
          <strong>{title}</strong>
          <span className={thinking ? "stelis-chat-preview thinking" : "stelis-chat-preview"}>
            {activity ?? (entryText(entries.at(-1)) || emptyMessage)}
          </span>
        </span>
        {unread > 0 ? (
          <span className="stelis-chat-row-unread" aria-label={`${unread} ${labels.unread}`}>
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>,
      sidebar,
    );
  if (!visible || workspace === null) return row;

  return (
    <>
      {row}
      {createPortal(
        <>
          <header className="stelis-chat-header stelis-chat-toolbar">
            <span className="stelis-chat-avatar" aria-hidden="true">
              {avatar ? <img src={avatar} alt="" /> : title.trim().slice(0, 2).toLocaleUpperCase()}
            </span>
            <div className="stelis-chat-title">
              <strong>{title}</strong>
              <small role="status">
                <span
                  className={`stelis-chat-dot${thinking ? " thinking" : ""}`}
                  aria-hidden="true"
                />
                {activity ?? labels.idle}
              </small>
            </div>
            {onEdit && (
              <Button variant="ghost" type="button" onClick={onEdit}>
                {labels.editBot}
              </Button>
            )}
            {onWatch !== undefined ? (
              <Button variant="ghost" title={labels.terminal} onClick={onWatch}>
                {labels.terminal}
              </Button>
            ) : null}
            <ChatCloseButton label={labels.close} onClick={onClose} />
          </header>
          <div className="stelis-chat-conversation">
            {suggestions.length > 0 ? (
              <div className="stelis-chat-actions">
                {suggestions.map((suggestion) => (
                  <Button
                    variant="ghost"
                    key={suggestion.label}
                    onClick={() => setDraft(suggestion.content)}
                  >
                    {suggestion.label}
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="stelis-chat-messages" role="log" aria-label={title} ref={messages}>
              {entries.length === 0 ? <p className="stelis-chat-empty">{emptyMessage}</p> : null}
              {entries.map((entry) =>
                queued.has(entry.id) ? (
                  <div key={entry.id} className="stelis-chat-queued">
                    <div className={`stelis-chat-bubble ${entry.from} queued`}>
                      {entryText(entry)}
                      {attachmentCards(entry)}
                    </div>
                    <small>
                      {labels.queued}
                      {entry.id === firstQueued ? (
                        <Button variant="ghost" type="button" onClick={() => void interrupt()}>
                          {labels.interrupt}
                        </Button>
                      ) : null}
                    </small>
                  </div>
                ) : entry.from === "bot" && entry.runId !== undefined ? (
                  <div key={entry.id} className="stelis-chat-bot-message">
                    <div className={bubbleClass(entry)}>
                      {entryText(entry)}
                      {attachmentCards(entry)}
                    </div>
                    <SessionMenu
                      live={live(entry.runId)}
                      reopenable={
                        sessions.get(entry.runId)?.reopenable === true ||
                        runs.get(entry.runId)?.reopenable === true
                      }
                      labels={labels}
                      onAttach={(trigger) => watch(entry.runId!, trigger)}
                      onReopen={(trigger) => void reopen(entry.runId!, trigger)}
                    />
                  </div>
                ) : (
                  <div key={entry.id} className={bubbleClass(entry)}>
                    {entryText(entry)}
                    {attachmentCards(entry)}
                  </div>
                ),
              )}
              {thinking ? (
                <div className="stelis-chat-bot-message">
                  <div
                    className="stelis-chat-bubble bot stelis-chat-typing"
                    aria-label={labels.thinking}
                  >
                    <span />
                    <span />
                    <span />
                  </div>
                  {workingRunId !== undefined ? (
                    <Button
                      variant="ghost"
                      type="button"
                      className={`stelis-chat-session-button${workingCommand ? " with-command" : ""}`}
                      aria-label={labels.watchSession}
                      title={workingCommand ?? labels.watchSession}
                      aria-haspopup="dialog"
                      disabled={!live(workingRunId)}
                      onClick={(event) => watch(workingRunId, event.currentTarget)}
                    >
                      <TerminalIcon />
                      {workingCommand ? <code>{workingCommand}</code> : null}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {error !== undefined ? (
              <p className="stelis-chat-error" role="alert">
                {sendError ?? error}
              </p>
            ) : null}

            <form
              className="stelis-chat-compose"
              onDragOver={(event) => {
                event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (!lock.current)
                  setFiles((previous) => [...previous, ...Array.from(event.dataTransfer.files)]);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              {files.length > 0 && (
                <ul className="stelis-chat-pending-files" aria-label={labels.attachFiles}>
                  {files.map((file, index) => (
                    <li key={index}>
                      <span>
                        {file.name} <small>{fileSize(file.size)}</small>
                      </span>
                      <Button
                        variant="ghost"
                        type="button"
                        disabled={sending}
                        aria-label={`${labels.removeFile}: ${file.name}`}
                        onClick={() =>
                          setFiles((previous) => previous.filter((_, i) => i !== index))
                        }
                      >
                        ×
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <input
                type="file"
                multiple
                hidden
                ref={fileInput}
                aria-label={labels.attachFiles}
                disabled={sending}
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? []);
                  setFiles((previous) => [...previous, ...selected]);
                  event.target.value = "";
                }}
              />
              <DropdownMenu>
                <DropdownMenuTrigger
                  disabled={sending}
                  render={
                    <Button
                      className="stelis-chat-add"
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label={labels.addToMessage}
                      title={labels.addToMessage}
                    />
                  }
                >
                  <PlusIcon className="st:size-5" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" aria-label={labels.addToMessage}>
                  <DropdownMenuItem onClick={() => fileInput.current?.click()}>
                    <PaperclipIcon aria-hidden="true" />
                    {labels.attachFiles}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Textarea
                rows={1}
                aria-label={labels.message}
                placeholder={labels.message}
                disabled={sending}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
              />
              <Button
                type="submit"
                disabled={sending || catchingUp || (draft.trim() === "" && files.length === 0)}
              >
                {labels.send}
              </Button>
            </form>
          </div>
          {watching !== undefined && (
            <ChatTerminalModal
              session={sessions.get(watching) ?? { runId: watching }}
              running={live(watching)}
              waiting={live(watching) && waitingRunIds.has(watching)}
              labels={labels}
              returnFocus={terminalTrigger.current}
              onClose={() => setWatching(undefined)}
            />
          )}
        </>,
        workspace,
      )}
    </>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function messageForm(content: string, files: readonly File[]): FormData {
  const form = new FormData();
  form.append("content", content);
  for (const file of files) form.append("files", file);
  return form;
}
