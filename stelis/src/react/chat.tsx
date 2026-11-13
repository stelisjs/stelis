import { fieldOptionsLabels, type FieldOptionsLabels } from "./chat-field-options.js";
import filterVintageIcon from "@iconify-icons/ic/baseline-filter-vintage";
import { Icon } from "@iconify/react";
import {
  ArrowDownToDotIcon,
  BotMessageSquareIcon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwClockIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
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
import type { Attachment } from "../core/bots/attachment.js";
import { ChatAttachment } from "./chat-attachment.js";
import { ChatShadow } from "./chat-shadow.js";
import { stelisVersion } from "./generated/stelis-version.js";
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
import { ChatBotSettings, useBotSettings } from "./chat-bot-settings.js";
import { ChatTriggers } from "./chat-triggers.js";
import { ChatMonitoring, monitoringLabels, type MonitoringLabels } from "./chat-monitoring.js";
import {
  ChatPluginSettings,
  pluginNeedsSettings,
  pluginSettingsLabels,
  usePluginList,
  type PluginList,
  type PluginSettingsLabels,
} from "./chat-plugin-settings.js";
import type { DynamicBotInstance } from "../core/bots/dynamic-bot-registry.js";
import { reason } from "../shared/reason.js";
import { servedUi } from "../shared/served-ui.js";

export interface ChatToolCall {
  name: string;
  input?: Record<string, unknown>;
  status: "running" | "done" | "failed";
  output?: string;
}

export interface ChatEntry {
  id: string;
  from: "user" | "bot" | "system" | "tool";
  text: string;
  notice?: "session-finished";
  attachments?: Attachment[];
  /** Localized system notice, rendered using the corresponding chat label. */
  status?: "failed";
  /** The bot session that sent this message, offered for attaching or reopening. */
  runId?: string;
  /** The call a "tool" entry records; `text` is its one-line summary. */
  tool?: ChatToolCall;
}

export interface ChatLabels extends PluginSettingsLabels, FieldOptionsLabels, MonitoringLabels {
  chat: string;
  settings: string;
  navigation: string;
  botAvatar: string;
  editBot: string;
  editBotHelp: string;
  botSettingsHelp: string;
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
  toolRunning: string;
  toolDone: string;
  toolFailed: string;
  toolInput: string;
  toolOutput: string;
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
  botSettingsHelp: "Choose how this bot runs its sessions.",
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
  toolRunning: "running",
  toolDone: "done",
  toolFailed: "failed",
  toolInput: "Input",
  toolOutput: "Output",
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
  /**
   * `button` floats the launcher over the bottom-right corner. `bar` renders a status bar where
   * the chat is placed, with the stelis version on the left and the launcher on the right; the
   * `statusBar` of the UI's entry in `config.ui` sets its look. Defaults to `button`.
   */
  launcher?: "button" | "bar";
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
    <ChatShadow inline={props.launcher === "bar"}>
      <ChatWidget {...props} />
    </ChatShadow>
  );
}

function ChatWidget(props: ChatProps) {
  const configuredBots = configuredBotsOf(props);
  const labels = { ...defaultLabels, ...props.labels };
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const dynamic = useDynamicChatBots(props.dynamicBots === true, open);
  const botSettings = useBotSettings(open);
  const bots = [
    ...configuredBots,
    ...dynamic.bots.filter((bot) => !configuredBots.some((entry) => entry.bot === bot.bot)),
  ];
  const [screen, setScreen] = useState<Screen>("chat");
  const screens = (
    [
      ["chat", labels.chat, BotMessageSquareIcon],
      ["triggers", labels.triggers, ArrowDownToDotIcon],
      ["monitoring", labels.monitoring, RotateCcwClockIcon],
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
  const [configuring, setConfiguring] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const current = bots.find((bot) => bot.bot === selected) ?? bots[0];
  const configured = bots.find((bot) => bot.bot === configuring);
  const active = creating || editing || configured ? undefined : current;
  const activeBot = active?.bot;
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const openedFromLauncher = useRef(false);
  const [unreadByBot, setUnreadByBot] = useState<Record<string, number>>({});
  const reportUnread = (bot: string, unread: number) => {
    setUnreadByBot((previous) =>
      previous[bot] === unread ? previous : { ...previous, [bot]: unread },
    );
  };
  const unread = bots.reduce((total, bot) => total + (unreadByBot[bot.bot] ?? 0), 0);
  const setOpen = (value: boolean) => {
    openedFromLauncher.current = value;
    setLocalOpen(value);
    props.onOpenChange?.(value);
  };
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setScreen("chat");
      setSection("plugins");
      setPlugin(undefined);
      setSelected(undefined);
      setCreating(false);
      setEditing(undefined);
      setConfiguring(undefined);
    }
  }
  const preparedBot = preparedBotOf(props);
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
            ? creating || editing || configured
              ? ".stelis-chat-create input, .stelis-chat-bot-settings button"
              : activeBot === undefined
                ? ".stelis-chat-bot-row, .stelis-chat-new-bot"
                : "textarea"
            : {
                settings: ".stelis-chat-settings-section[aria-current]",
                triggers: ".stelis-chat-triggers-page button:not([disabled])",
                monitoring: '.stelis-chat-monitoring-filter [role="checkbox"]',
              }[screen],
        ) ?? panel.current?.querySelector<HTMLElement>("button");
      target?.focus();
    }
  }, [open, activeBot, creating, editing, configured, screen, workspace]);

  const title = panelTitle(screen, screens, labels, active);
  const bar = props.launcher === "bar";
  const barStyle = servedUi()?.statusBar;
  const trigger = (
    <DialogTrigger
      ref={launcher}
      className="stelis-chat-launcher"
      aria-label={launcherLabel(labels, open, unread)}
      aria-expanded={open}
    >
      <Icon
        icon={filterVintageIcon}
        ssr
        width={bar ? 18 : 28}
        height={bar ? 18 : 28}
        aria-hidden="true"
        focusable="false"
      />
      {open ? null : <UnreadBadge className="stelis-chat-badge" unread={unread} />}
    </DialogTrigger>
  );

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
          <ChatNavigation
            screens={screens}
            screen={screen}
            attention={attention}
            labels={labels}
            onSelect={setScreen}
          />
          <div className="stelis-chat-screen" hidden={screen !== "chat"}>
            <ChatBotsSidebar
              labels={labels}
              canCreate={props.dynamicBots === true && dynamic.templates.length > 0}
              failed={props.dynamicBots === true && dynamic.error}
              loading={props.dynamicBots === true && dynamic.loading}
              empty={bots.length === 0}
              list={setSidebar}
              onCreate={() => {
                setCreating(true);
                setEditing(undefined);
                setConfiguring(undefined);
                setSelected(undefined);
              }}
              onRetry={dynamic.retry}
            />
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
              ) : configured ? (
                <ChatBotSettings
                  key={configured.bot}
                  bot={configured}
                  settings={botSettings.settings[configured.bot]!}
                  labels={labels}
                  onCancel={() => setConfiguring(undefined)}
                  onClose={() => setOpen(false)}
                  onSaved={(saved) => {
                    botSettings.saved(configured.bot, saved);
                    setConfiguring(undefined);
                  }}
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
            <ChatSettings
              sections={sections}
              section={section}
              plugin={plugin}
              pluginList={pluginList}
              labels={labels}
              onSection={(key) => {
                setSection(key);
                setPlugin(undefined);
              }}
              onPlugin={setPlugin}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
        {bar ? (
          <div
            className="stelis-chat-bar"
            style={{ background: barStyle?.background, borderTop: barStyle?.border }}
          >
            <span className="stelis-chat-version" style={{ opacity: barStyle?.versionOpacity }}>
              stelis v{stelisVersion}
            </span>
            {trigger}
          </div>
        ) : (
          trigger
        )}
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
              setConfiguring(undefined);
              setSelected(bot.bot);
            }}
            onEdit={editAction(bot.bot, dynamic.editable, botSettings.settings, {
              edit: setEditing,
              configure: setConfiguring,
            })}
            onClose={() => setOpen(false)}
            onUnreadChange={reportUnread}
          />
        ))}
      </Dialog>
    </TooltipProvider>
  );
}

function panelTitle(
  screen: Screen,
  screens: [Screen, string, LucideIcon][],
  labels: ChatLabels,
  active?: ChatBot,
) {
  if (screen !== "chat") {
    return screens.find(([key]) => key === screen)![1];
  }
  return active?.title ?? active?.bot ?? labels.bots;
}

function editAction(
  bot: string,
  editable: Record<string, DynamicBotInstance>,
  settings: Record<string, unknown>,
  { edit, configure }: { edit(instance: DynamicBotInstance): void; configure(bot: string): void },
) {
  const instance = editable[bot];
  if (instance) {
    return () => edit(instance);
  }
  if (settings[bot]) {
    return () => configure(bot);
  }
  return undefined;
}

function preparedBotOf(props: ChatProps): ChatBot | undefined {
  return "bot" in props && props.draft?.trim() ? props : undefined;
}

function configuredBotsOf(props: ChatProps): readonly ChatBot[] {
  if ("bots" in props) {
    return props.bots;
  }
  if ("bot" in props) {
    return [props];
  }
  return [];
}

function launcherLabel(labels: ChatLabels, open: boolean, unread: number) {
  if (open) {
    return labels.close;
  }
  return unread > 0 ? `${labels.open}, ${unread} ${labels.unread}` : labels.open;
}

function UnreadBadge({
  className,
  unread,
  label,
}: {
  className: string;
  unread: number;
  label?: string;
}) {
  if (unread <= 0) {
    return null;
  }
  return (
    <span className={className} aria-label={label}>
      {unread > 99 ? "99+" : unread}
    </span>
  );
}

function ChatNavigation({
  screens,
  screen,
  attention,
  labels,
  onSelect,
}: {
  screens: [Screen, string, LucideIcon][];
  screen: Screen;
  attention: number;
  labels: ChatLabels;
  onSelect(screen: Screen): void;
}) {
  return (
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
                  onClick={() => onSelect(key)}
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
  );
}

function ChatBotsSidebar({
  labels,
  canCreate,
  failed,
  loading,
  empty,
  list,
  onCreate,
  onRetry,
}: {
  labels: ChatLabels;
  canCreate: boolean;
  failed: boolean;
  loading: boolean;
  empty: boolean;
  list(element: HTMLDivElement | null): void;
  onCreate(): void;
  onRetry(): void;
}) {
  return (
    <aside className="stelis-chat-sidebar" aria-label={labels.bots}>
      <ChatResizeHandle label={labels.resizeBots} />
      <header className="stelis-chat-header stelis-chat-list-header">
        <strong>{labels.bots}</strong>
        {canCreate ? (
          <Button
            variant="ghost"
            type="button"
            className="stelis-chat-new-bot"
            aria-label={labels.newBot}
            title={labels.newBot}
            onClick={onCreate}
          >
            <PlusIcon strokeWidth={1.7} aria-hidden="true" />
          </Button>
        ) : null}
      </header>
      {failed ? (
        <div className="stelis-chat-discovery-error" role="alert">
          <p>{labels.botTemplatesFailed}</p>
          <Button variant="ghost" type="button" onClick={onRetry}>
            {labels.retryBotTemplates}
          </Button>
        </div>
      ) : null}
      <div ref={list} className="stelis-chat-bots" />
      {empty ? (
        <p className="stelis-chat-empty" role="status">
          {loading ? labels.loading : labels.noBots}
        </p>
      ) : null}
    </aside>
  );
}

function ChatSettings({
  sections,
  section,
  plugin,
  pluginList,
  labels,
  onSection,
  onPlugin,
  onClose,
}: {
  sections: [SettingsSection, string][];
  section: SettingsSection;
  plugin?: string;
  pluginList: PluginList;
  labels: ChatLabels;
  onSection(section: SettingsSection): void;
  onPlugin(plugin: string | undefined): void;
  onClose(): void;
}) {
  return (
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
              onClick={() => onSection(key)}
            >
              {label}
            </Button>
          ))}
        </nav>
      </aside>
      <div className="stelis-chat-workspace">
        <header className="stelis-chat-header stelis-chat-toolbar">
          {plugin ? (
            <ChatBackButton label={labels.back} onClick={() => onPlugin(undefined)} />
          ) : null}
          <div className="stelis-chat-title">
            <strong>
              {sections.find(([key]) => key === section)?.[1]}
              {plugin ? ` › ${plugin}` : ""}
            </strong>
          </div>
          <ChatCloseButton label={labels.close} onClick={onClose} />
        </header>
        <ChatPluginSettings
          list={pluginList}
          labels={labels}
          selected={plugin}
          onSelect={onPlugin}
        />
      </div>
    </div>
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

const readListeners = new Set<() => void>();

function subscribeToReads(listener: () => void) {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

function useOpenedChat(projectedChatId: string | undefined) {
  const [opened, setOpened] = useState<string>();
  if (opened !== undefined && projectedChatId === opened) {
    setOpened(undefined);
  }
  return [opened ?? projectedChatId, setOpened] as const;
}

function useReadCount(key: string | undefined, visible: boolean, arrived: number): number {
  const read = useSyncExternalStore(subscribeToReads, () =>
    key === undefined ? 0 : Number(localStorage.getItem(key) ?? 0),
  );
  useEffect(() => {
    if (!visible || key === undefined || read >= arrived) {
      return;
    }
    localStorage.setItem(key, String(arrived));
    for (const listener of readListeners) {
      listener();
    }
  }, [visible, arrived, key, read]);
  return read;
}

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
  const [chatId, setOpened] = useOpenedChat(projectedChatId);

  const { thinking, activity, awaitingReply, waitingRunIds, queued, runningRunId } = useChatStatus(
    chatId,
    running,
  );
  const workingRunId = terminalRunId ?? runningRunId;
  const sessions = useChatSessions(chatId);
  const workingCommand =
    workingRunId === undefined ? undefined : sessionCommand(sessions.get(workingRunId));
  const [watching, setWatching] = useState<{ runId: string; trigger: HTMLElement }>();
  const watch = (runId: string, trigger: HTMLElement) => setWatching({ runId, trigger });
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
  const arrived = entries.filter((entry) => entry.from !== "user" && entry.from !== "tool").length;
  const runningTool = entries.findLast((entry) => entry.tool?.status === "running");
  const lastMessage = entries.findLast((entry) => entry.from !== "tool");

  const read = useReadCount(
    chatId === undefined ? undefined : `${readStoragePrefix}:${chatId}`,
    visible,
    arrived,
  );
  const unread = Math.max(0, arrived - read);
  useEffect(() => {
    onUnreadChange(bot, unread);
  }, [bot, unread, onUnreadChange]);

  useEffect(() => {
    if (visible) {
      messages.current?.scrollTo({ top: messages.current.scrollHeight });
    }
  }, [visible, workspace, entries.length, thinking]);

  const request = async <T,>(path: string, body?: unknown): Promise<T> => {
    const form = body instanceof FormData;
    const response = await fetch(`${client.url}${path}`, {
      method: "POST",
      headers: form ? undefined : { "content-type": "application/json" },
      body: form ? body : JSON.stringify(body ?? {}),
    });
    const json = (await response.json()) as T & { error?: { message: string } };
    if (!response.ok) {
      throw new Error(json.error?.message ?? `${response.status}`);
    }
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
    if ((content === "" && files.length === 0) || lock.current || catchingUp) {
      return;
    }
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
    if (chatId === undefined) {
      return;
    }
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

  const status = chatStatusText(
    labels,
    catchingUp,
    awaitingReply,
    thinking,
    activity ?? runningTool?.text,
  );

  const row =
    sidebar &&
    createPortal(
      <Button
        variant="ghost"
        className="stelis-chat-bot-row"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        <ChatAvatar avatar={avatar} title={title} />
        <span className="stelis-chat-bot-summary">
          <strong>{title}</strong>
          <span className={thinking ? "stelis-chat-preview thinking" : "stelis-chat-preview"}>
            {status ?? (entryText(lastMessage) || emptyMessage)}
          </span>
        </span>
        <UnreadBadge
          className="stelis-chat-row-unread"
          unread={unread}
          label={`${unread} ${labels.unread}`}
        />
      </Button>,
      sidebar,
    );
  if (!visible || workspace === null) {
    return row;
  }

  return (
    <>
      {row}
      {createPortal(
        <>
          <header className="stelis-chat-header stelis-chat-toolbar">
            <ChatAvatar avatar={avatar} title={title} />
            <div className="stelis-chat-title">
              <strong>{title}</strong>
              <small role="status">
                <span
                  className={`stelis-chat-dot${thinking ? " thinking" : ""}`}
                  aria-hidden="true"
                />
                {status ?? labels.idle}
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
                entry.tool !== undefined ? (
                  <ChatToolEntry key={entry.id} entry={entry} tool={entry.tool} labels={labels} />
                ) : queued.has(entry.id) ? (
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
                <ChatTyping
                  labels={labels}
                  activity={activity}
                  runId={workingRunId}
                  command={workingCommand}
                  live={workingRunId !== undefined && live(workingRunId)}
                  onWatch={watch}
                />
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
                if (!lock.current) {
                  setFiles((previous) => [...previous, ...Array.from(event.dataTransfer.files)]);
                }
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <PendingFiles
                files={files}
                disabled={sending}
                labels={labels}
                onRemove={(index) => setFiles((previous) => previous.filter((_, i) => i !== index))}
              />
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
              session={sessions.get(watching.runId) ?? { runId: watching.runId }}
              running={live(watching.runId)}
              waiting={live(watching.runId) && waitingRunIds.has(watching.runId)}
              labels={labels}
              returnFocus={watching.trigger}
              onClose={() => setWatching(undefined)}
            />
          )}
        </>,
        workspace,
      )}
    </>
  );
}

function chatStatusText(
  labels: ChatLabels,
  catchingUp: boolean,
  awaitingReply: boolean,
  thinking: boolean,
  activity: string | undefined,
): string | undefined {
  if (catchingUp) {
    return labels.loading;
  }
  if (awaitingReply) {
    return labels.awaitingReply;
  }
  if (!thinking) {
    return undefined;
  }
  return activity ?? labels.thinking;
}

function sessionCommand(session?: { command?: string }): string | undefined {
  return session?.command?.replace(/\s+/g, " ").trim() || undefined;
}

function ChatAvatar({ avatar, title }: { avatar?: string; title: string }) {
  return (
    <span className="stelis-chat-avatar" aria-hidden="true">
      {avatar ? <img src={avatar} alt="" /> : title.trim().slice(0, 2).toLocaleUpperCase()}
    </span>
  );
}

function ChatToolEntry({
  entry,
  tool,
  labels,
}: {
  entry: ChatEntry;
  tool: ChatToolCall;
  labels: ChatLabels;
}) {
  const status =
    tool.status === "running"
      ? labels.toolRunning
      : tool.status === "failed"
        ? labels.toolFailed
        : labels.toolDone;
  const sections = [
    tool.input === undefined ? undefined : [labels.toolInput, JSON.stringify(tool.input, null, 2)],
    tool.output === undefined ? undefined : [labels.toolOutput, tool.output],
  ].filter((section) => section !== undefined);
  return (
    <details className={`stelis-chat-tool ${tool.status}`}>
      <summary title={entry.text}>
        <span className="stelis-chat-tool-mark" role="img" aria-label={status} />
        <span className="stelis-chat-tool-text">{entry.text}</span>
      </summary>
      {sections.map(([title, body]) => (
        <section key={title}>
          <h4>{title}</h4>
          <pre>{body}</pre>
        </section>
      ))}
    </details>
  );
}

function ChatTyping({
  labels,
  activity,
  runId,
  command,
  live,
  onWatch,
}: {
  labels: ChatLabels;
  activity?: string;
  runId?: string;
  command?: string;
  live: boolean;
  onWatch(runId: string, trigger: HTMLElement): void;
}) {
  return (
    <div className="stelis-chat-bot-message">
      <div
        className="stelis-chat-bubble bot stelis-chat-typing"
        aria-label={activity ?? labels.thinking}
      >
        <span className="stelis-chat-typing-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        {activity ? <small>{activity}</small> : null}
      </div>
      {runId !== undefined ? (
        <Button
          variant="ghost"
          type="button"
          className={`stelis-chat-session-button${command ? " with-command" : ""}`}
          aria-label={labels.watchSession}
          title={command ?? labels.watchSession}
          aria-haspopup="dialog"
          disabled={!live}
          onClick={(event) => onWatch(runId, event.currentTarget)}
        >
          <TerminalIcon />
          {command ? <code>{command}</code> : null}
        </Button>
      ) : null}
    </div>
  );
}

function PendingFiles({
  files,
  disabled,
  labels,
  onRemove,
}: {
  files: readonly File[];
  disabled: boolean;
  labels: ChatLabels;
  onRemove(index: number): void;
}) {
  if (files.length === 0) {
    return null;
  }
  return (
    <ul className="stelis-chat-pending-files" aria-label={labels.attachFiles}>
      {files.map((file, index) => (
        <li key={index}>
          <span>
            {file.name} <small>{fileSize(file.size)}</small>
          </span>
          <Button
            variant="ghost"
            type="button"
            disabled={disabled}
            aria-label={`${labels.removeFile}: ${file.name}`}
            onClick={() => onRemove(index)}
          >
            ×
          </Button>
        </li>
      ))}
    </ul>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function messageForm(content: string, files: readonly File[]): FormData {
  const form = new FormData();
  form.append("content", content);
  for (const file of files) {
    form.append("files", file);
  }
  return form;
}
