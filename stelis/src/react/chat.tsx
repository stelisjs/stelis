import {
  fieldOptionsLabels,
  type FieldOptionsLabels,
} from "./chat-field-options.js";
import filterVintageIcon from "@iconify-icons/ic/baseline-filter-vintage";
import { Icon } from "@iconify/react";
import {
  BotMessageSquareIcon,
  CheckIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  HashIcon,
  LoaderCircleIcon,
  MessageSquarePlusIcon,
  MessageSquareReplyIcon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwClockIcon,
  SettingsIcon,
  SquareTerminalIcon,
  WrenchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { ChatAttachment } from "./chat-attachment.js";
import { ChatPortalContext, useChatPortal } from "./chat-portal.js";
import { ChatShadow } from "./chat-shadow.js";
import { stelisVersion } from "./generated/stelis-version.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip.js";
import { Button } from "./ui/button.js";
import { CodeBlock, CodeBlockContent } from "./ui/code-block.js";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "./ui/trace.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { ChatStep } from "./chat-step.js";
import { stepLineLabels, type StepLineLabels } from "./step-line.js";
import { Textarea } from "./ui/textarea.js";
import {
  chatNavigation,
  type ChatScreen,
  type ChatState,
  type SettingsSection,
} from "../core/system/ui/chat-navigation.js";
import { createSystemStore } from "./store.js";
import { useStelisClient } from "./provider.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { SessionMenu, TerminalIcon, useRuns } from "./chat-session.js";
import type { TerminalRun } from "./client.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { useChatSessions } from "./chat-sessions.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import { useChatStatus } from "./chat-status.js";
import {
  useChatBot,
  useDynamicChatBots,
  type ChatChannelView,
} from "./dynamic-chat-bots.js";
import { ChatCreateBot } from "./chat-create-bot.js";
import {
  ChatWorkflows,
  useWorkflows,
  workflowLabels,
  type WorkflowLabels,
} from "./chat-workflows.js";
import type { ChatSquishmoji } from "./chat-bot-avatars.js";
import { ChatBotSettings, useBotSettings } from "./chat-bot-settings.js";
import { Squishmoji } from "./squishmoji/squishmoji.js";
import {
  ChatRuns,
  runLabels,
  useRunList,
  type RunLabels,
} from "./chat-runs.js";
import {
  ChatSessionTypeList,
  ChatSessionTypeSettings,
  sessionTypeLabels,
  useSessionTypes,
  type SessionTypeLabels,
} from "./chat-session-types.js";
import {
  ChatMonitoring,
  monitoringLabels,
  type MonitoringLabels,
} from "./chat-monitoring.js";
import {
  ChatPluginSettings,
  pluginNeedsSettings,
  pluginSettingsLabels,
  usePluginList,
  type PluginList,
  type PluginSettingsLabels,
} from "./chat-plugin-settings.js";
import type {
  ChatEntry,
  ChatToolCall,
} from "../core/bots/projections/chat-projection.js";
import type { Subscription } from "../core/system/events/stelis-events.js";
import {
  OpenChannel,
  ReopenRun,
  ResetChannelSession,
  SendChannelMessage,
  StopChannel,
} from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { servedUi } from "../shared/served-ui.js";
import { sendForResult } from "./system-requests.js";

export type {
  ChatEntry,
  ChatToolCall,
} from "../core/bots/projections/chat-projection.js";

export interface ChatLabels
  extends
    PluginSettingsLabels,
    FieldOptionsLabels,
    MonitoringLabels,
    RunLabels,
    SessionTypeLabels,
    StepLineLabels,
    WorkflowLabels {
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
  botPrompt: string;
  commandPreview: string;
  commandPreviewFailed: string;
  newSessionCommand: string;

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
  queued: string;
  interrupt: string;
  toolRunning: string;
  toolDone: string;
  toolFailed: string;
  oneToolRunning: string;
  oneToolRan: string;
  toolsRunning: string;
  toolsRan: string;
  exited: string;
  sessionDetails: string;
  sessionOptions: string;
  watchSession: string;
  attachSession: string;
  reopenTerminal: string;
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
  channels: string;
  directMessages: string;
  channelBots: string;
  channelMessage: string;
  emptyChannel: string;
  searchBots: string;
  noBots: string;
  noMatches: string;
  resizeBots: string;
  back: string;
  thread: string;
  closeThread: string;
  replyInThread: string;
  copyMessage: string;
  copied: string;
  copyFailed: string;
  reply: string;
  replies: string;
  threadMessage: string;
  newSession: string;
  newSessionDivider: string;
  /** `{bots}` is replaced with the channel's bots, as `@a, @b or @c`. */
  nobodyNotified: string;
  or: string;
}

const defaultLabels: ChatLabels = {
  chat: "Chat",
  settings: "Settings",
  ...pluginSettingsLabels,
  ...fieldOptionsLabels,
  ...monitoringLabels,
  ...runLabels,
  ...sessionTypeLabels,
  ...stepLineLabels,
  ...workflowLabels,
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
  botPrompt: "Profile prompt",
  commandPreview: "Commands",
  commandPreviewFailed: "Could not generate commands.",
  newSessionCommand: "CLI command executed on new session",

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
  exited: "exited",
  sessionDetails: "Session details",
  sessionOptions: "Session options",
  watchSession: "Watch session",
  attachSession: "Attach to session",
  reopenTerminal: "Reopen session",
  queued: "queued until the bot finishes",
  interrupt: "interrupt",
  toolRunning: "Running {tool}",
  toolDone: "Ran {tool}",
  toolFailed: "Failed to run {tool}",
  oneToolRunning: "Running 1 tool",
  oneToolRan: "Ran 1 tool",
  toolsRunning: "Running {count} tools",
  toolsRan: "Ran {count} tools",
  message: "Message the bot…",
  send: "send",
  addToMessage: "Add to message",
  attachFiles: "Attach file",
  removeFile: "Remove file",
  bots: "Bots",
  channels: "Channels",
  directMessages: "Direct messages",
  channelBots: "Bots in this channel",
  channelMessage: "Message {channel}…",
  emptyChannel: "No messages in this channel yet.",
  searchBots: "Search bots",
  noBots: "No bots available.",
  noMatches: "No bots found.",
  resizeBots: "Resize bots panel",
  back: "Back",
  thread: "Thread",
  closeThread: "close thread",
  replyInThread: "Reply in thread",
  copyMessage: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  reply: "reply",
  replies: "replies",
  threadMessage: "Reply…",
  newSession: "New session",
  newSessionDivider: "New session from here",
  nobodyNotified: "Nobody was notified. Mention {bots}.",
  or: "or",
};

export interface ChatBot {
  bot: string;
  channelId?: string;
  entries: readonly ChatEntry[];
  catchingUp: boolean;
  thinking?: boolean;
  title?: string;
  /** An image URL, or the squishmoji to draw, for the bot list and conversation header. Defaults to initials. */
  avatar?: string | ChatSquishmoji;
  emptyMessage?: string;
  labels?: Partial<ChatLabels>;
  /** Override chat creation for apps that reuse a shared conversation. */
  openChat?(): Promise<string>;
  onWatch?(): void;
  /** The run doing this bot's work. Offered beside the thinking dots once it is available. */
  terminalRunId?: string;
  /** The running run of each thread, keyed by the thread's root message id. */
  threadRuns?: Readonly<Record<string, string>>;
  /** The bots of the channel shown, when it is not a direct message. */
  subscriptions?: readonly Subscription[];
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
   * `statusBar` of the UI's entry in `config.ui` sets its look. `none` renders no launcher, for
   * an app that opens the chat with `open`. `page` fills the page with the chat, with no launcher,
   * dialog or close buttons. Defaults to `button`.
   */
  launcher?: "button" | "bar" | "none" | "page";
  labels?: Partial<ChatLabels>;
}

/** Discover saved bots with dynamicBots, or supply props for one or more bots. */
export type ChatProps = ChatWidgetProps &
  (ChatBot | { bots: readonly ChatBot[] } | { dynamicBots: true });

const chatStore = createSystemStore(chatNavigation);

/**
 * Chat includes its own styles and isolates all content in a shadow root. The
 * `stelis.ShowChat` and `stelis.CloseChat` UI commands navigate it.
 */
export function Chat(props: ChatProps) {
  return (
    <ChatShadow inline={props.launcher === "bar"}>
      <chatStore.StoreProvider>
        <ChatWidget {...props} />
      </chatStore.StoreProvider>
    </ChatShadow>
  );
}

function ChatWidget(props: ChatProps) {
  const configuredBots = configuredBotsOf(props);
  const labels = { ...defaultLabels, ...props.labels };
  const view = chatStore.useStore();
  const { ShowChat, CloseChat } = chatStore.useCommands();
  const page = props.launcher === "page";
  const requestedOpen = page || props.open;
  const open = requestedOpen ?? view.open;
  const { screen } = view;
  const dynamic = useDynamicChatBots(props.dynamicBots === true, open);
  const botSettings = useBotSettings(open);
  const sessionTypes = useSessionTypes(open);
  const runProjection = useRunList(open);
  const bots = [
    ...configuredBots,
    ...dynamic.bots.filter(
      (bot) => !configuredBots.some((entry) => entry.bot === bot.bot),
    ),
  ];
  const screens: [ChatScreen, string, LucideIcon][] = [
    ["chat", labels.chat, BotMessageSquareIcon],
    ["runs", labels.runs, SquareTerminalIcon],
    ["monitoring", labels.monitoring, RotateCcwClockIcon],
    ["settings", labels.settings, SettingsIcon],
  ];
  const { section, plugin, sessionType } = view.settings;
  const sections: [SettingsSection, string][] = [
    ["plugins", labels.plugins],
    ...(sessionTypes.types.length > 0
      ? [["sessionTypes", labels.sessionTypes] as [SettingsSection, string]]
      : []),
  ];
  const pluginList = usePluginList(open);
  const attention = pluginList.plugins?.filter(pluginNeedsSettings).length ?? 0;
  const { newBot: creating } = view.chat;
  const selection = useSavedSelection(view.chat);
  const selected = selection.bot;
  const channels = dynamic.channels;
  const unselected =
    selection.channel === undefined && selection.bot === undefined;
  const currentChannel = unselected
    ? channels[0]
    : channels.find((channel) => channel.channelId === selection.channel);
  const current =
    selection.channel === undefined
      ? (bots.find((bot) => bot.bot === selected) ??
        (currentChannel === undefined ? bots[0] : undefined))
      : undefined;
  const liveEdit =
    view.chat.settings && selected ? dynamic.editable[selected] : undefined;
  const [edited, setEdited] = useState(liveEdit);
  if (liveEdit?.id !== edited?.id) {
    setEdited(liveEdit);
  }
  const editing = liveEdit && edited?.id === liveEdit.id ? edited : liveEdit;
  const configured =
    view.chat.settings && !editing && selected && botSettings.settings[selected]
      ? bots.find((bot) => bot.bot === selected)
      : undefined;
  const form = creating || editing || configured;
  const active = form ? undefined : current;
  const activeBot = active?.bot;
  const activeChannel = form ? undefined : currentChannel;
  const activeChannelId = activeChannel?.channelId;
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  const [directRows, setDirectRows] = useState<HTMLDivElement | null>(null);
  const [channelRows, setChannelRows] = useState<HTMLDivElement | null>(null);
  const openedFromLauncher = useRef(false);
  const [unreadByKey, setUnreadByKey] = useState<Record<string, number>>({});
  const reportUnread = (key: string, unread: number) => {
    setUnreadByKey((previous) =>
      previous[key] === unread ? previous : { ...previous, [key]: unread },
    );
  };
  const unread = [
    ...bots.map((bot) => `bot:${bot.bot}`),
    ...channels.map((channel) => `channel:${channel.channelId}`),
  ].reduce((total, key) => total + (unreadByKey[key] ?? 0), 0);
  const showBot = (bot?: string) => ShowChat({ screen: "chat", bot });
  const showChannel = (channel: string) =>
    ShowChat({ screen: "chat", channel });
  const latest = useRef(view);
  useEffect(() => {
    latest.current = view;
  });
  const backFromForm = (bot?: string) => {
    const { channel } = latest.current.chat;
    if (channel === undefined) {
      showBot(bot);
    } else {
      showChannel(channel);
    }
  };
  const leaveForm = (bot: string) => {
    const { open, chat } = latest.current;
    if (open && (chat.newBot || chat.settings)) {
      backFromForm(bot);
    }
  };
  const editBot = (bot: string, channel?: string) =>
    dynamic.editable[bot] || botSettings.settings[bot]
      ? () => ShowChat({ screen: "chat", bot, channel, settings: true })
      : undefined;
  const setOpen = (value: boolean) => {
    openedFromLauncher.current = value;
    if (value) {
      ShowChat({ screen: "chat" });
    } else {
      CloseChat();
    }
  };
  const reportedOpen = useRef(view.open);
  useEffect(() => {
    if (reportedOpen.current === view.open) {
      return;
    }
    reportedOpen.current = view.open;
    if (requestedOpen !== view.open) {
      props.onOpenChange?.(view.open);
    }
  }, [view.open]);
  useEffect(() => {
    if (requestedOpen === undefined || requestedOpen === view.open) {
      return;
    }
    if (requestedOpen) {
      ShowChat({ screen: "chat" });
    } else {
      CloseChat();
    }
  }, [requestedOpen]);
  const preparedBot = preparedBotOf(props);
  const preparedName = preparedBot?.bot;
  const preparedDraft = preparedBot?.draft;
  useEffect(() => {
    if (open && preparedName !== undefined && !openedFromLauncher.current) {
      showBot(preparedName);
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
              : activeBot === undefined && activeChannelId === undefined
                ? ".stelis-chat-bot-row, .stelis-chat-new-bot"
                : "textarea"
            : {
                settings: ".stelis-chat-settings-section[aria-current]",
                runs: ".stelis-chat-run-row",
                monitoring: '.stelis-chat-monitoring-filter [role="checkbox"]',
              }[screen],
        ) ?? panel.current?.querySelector<HTMLElement>("button");
      target?.focus();
    }
  }, [
    open,
    activeBot,
    activeChannelId,
    creating,
    editing,
    configured,
    screen,
    workspace,
  ]);

  const title = panelTitle(
    screen,
    screens,
    labels,
    active?.title ?? active?.bot ?? activeChannel?.name,
  );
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
      {open ? null : (
        <UnreadBadge className="stelis-chat-badge" unread={unread} />
      )}
    </DialogTrigger>
  );

  const screenViews = (
    <>
      <ChatNavigation
        screens={screens}
        screen={screen}
        attention={attention}
        labels={labels}
        onSelect={(key) =>
          ShowChat(
            key === "chat"
              ? { screen: key, ...view.chat }
              : key === "settings"
                ? { screen: key, ...view.settings }
                : { screen: key },
          )
        }
      />
      <div className="stelis-chat-screen" hidden={screen !== "chat"}>
        <ChatBotsSidebar
          labels={labels}
          canCreate={props.dynamicBots === true && dynamic.templates.length > 0}
          failed={props.dynamicBots === true && dynamic.error}
          loading={props.dynamicBots === true && dynamic.loading}
          empty={bots.length === 0}
          hasChannels={channels.length > 0}
          channelList={setChannelRows}
          directList={setDirectRows}
          onCreate={() => ShowChat({ screen: "chat", newBot: true })}
          onRetry={dynamic.retry}
        />
        <div ref={setWorkspace} className="stelis-chat-workspace">
          {creating || editing ? (
            <ChatCreateBot
              key={editing?.id ?? "create"}
              instance={editing}
              templates={dynamic.templates}
              labels={labels}
              onCancel={() => backFromForm(editing?.id)}
              onClose={() => setOpen(false)}
              onSaved={(instance) => {
                dynamic.saved(instance);
                leaveForm(instance.id);
              }}
            />
          ) : configured ? (
            <ChatBotSettings
              key={configured.bot}
              bot={configured}
              settings={botSettings.settings[configured.bot]!}
              labels={labels}
              onCancel={() => backFromForm(configured.bot)}
              onClose={() => setOpen(false)}
              onSaved={(saved) => {
                botSettings.saved(configured.bot, saved);
                leaveForm(configured.bot);
              }}
            />
          ) : active === undefined && activeChannel === undefined ? (
            <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-empty">
              <ChatCloseButton
                label={labels.close}
                onClick={() => setOpen(false)}
              />
            </header>
          ) : null}
        </div>
      </div>
      {screen === "runs" ? (
        <ChatRuns
          feed={runProjection}
          labels={labels}
          onClose={() => setOpen(false)}
        />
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
          sessionType={sessionType}
          sessionTypes={sessionTypes}
          labels={labels}
          onSection={(key) => ShowChat({ screen: "settings", section: key })}
          onPlugin={(name) =>
            ShowChat({
              screen: "settings",
              section: "plugins",
              plugin: name,
            })
          }
          onSessionType={(type) =>
            ShowChat({
              screen: "settings",
              section: "sessionTypes",
              sessionType: type,
            })
          }
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
  const botChats = bots.map((bot) => (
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
      rows={directRows}
      onSelect={() => showBot(bot.bot)}
      onEdit={editBot(bot.bot)}
      onClose={() => setOpen(false)}
      onUnreadChange={reportUnread}
    />
  ));
  const channelChats = channels.map(({ bots: subscribed, ...channel }) => (
    <ChannelChat
      key={channel.channelId}
      {...channel}
      members={subscribed.map((id) => {
        const bot = bots.find((each) => each.bot === id);
        return {
          bot: id,
          title: bot?.title ?? id,
          avatar: bot?.avatar,
          onEdit: editBot(id, channel.channelId),
        };
      })}
      labels={labels}
      sendError={props.sendError}
      visible={
        open && screen === "chat" && activeChannelId === channel.channelId
      }
      selected={!creating && currentChannel?.channelId === channel.channelId}
      workspace={workspace}
      rows={channelRows}
      onSelect={() => showChannel(channel.channelId)}
      onClose={() => setOpen(false)}
      onUnreadChange={reportUnread}
    />
  ));

  if (page) {
    return (
      <TooltipProvider>
        <main
          ref={panel}
          className="stelis-chat-panel stelis-chat-page"
          aria-label={title}
        >
          {screenViews}
        </main>
        {channelChats}
        {botChats}
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          ref={panel}
          finalFocus={launcher}
          className="stelis-chat-panel"
          aria-label={title}
        >
          <DialogTitle render={<span className="st:sr-only" />}>
            {title}
          </DialogTitle>
          {screenViews}
        </DialogContent>
        {bar ? (
          <div
            className="stelis-chat-bar"
            style={{
              background: barStyle?.background,
              borderTop: barStyle?.border,
            }}
          >
            <span
              className="stelis-chat-version"
              style={{ opacity: barStyle?.versionOpacity }}
            >
              stelis v{stelisVersion}
            </span>
            {trigger}
          </div>
        ) : props.launcher === "none" ? null : (
          trigger
        )}
        {channelChats}
        {botChats}
      </Dialog>
    </TooltipProvider>
  );
}

function panelTitle(
  screen: ChatScreen,
  screens: [ChatScreen, string, LucideIcon][],
  labels: ChatLabels,
  conversation?: string,
) {
  if (screen !== "chat") {
    return screens.find(([key]) => key === screen)![1];
  }
  return conversation ?? labels.bots;
}

const SELECTION_KEY = "stelis.chat.selected";

type Selection = Pick<ChatState["chat"], "bot" | "channel">;

function savedSelection(): Selection {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(SELECTION_KEY) ?? "null",
    );
    if (typeof saved !== "object" || saved === null) {
      return {};
    }
    const { bot, channel } = saved as Record<string, unknown>;
    return typeof channel === "string"
      ? { channel }
      : typeof bot === "string"
        ? { bot }
        : {};
  } catch {
    return {};
  }
}

function useSavedSelection({
  bot,
  channel,
  newBot,
}: ChatState["chat"]): Selection {
  useEffect(() => {
    const selection =
      channel !== undefined
        ? { channel }
        : bot !== undefined
          ? { bot }
          : undefined;
    if (selection !== undefined) {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
    }
  }, [bot, channel]);
  if (newBot) {
    return {};
  }
  return bot === undefined && channel === undefined
    ? savedSelection()
    : { bot, channel };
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
  return unread > 0
    ? `${labels.open}, ${unread} ${labels.unread}`
    : labels.open;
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
  screens: [ChatScreen, string, LucideIcon][];
  screen: ChatScreen;
  attention: number;
  labels: ChatLabels;
  onSelect(screen: ChatScreen): void;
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
                    badge > 0
                      ? `${label}, ${badge} ${labels.pluginsNeedingSettings}`
                      : label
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
  hasChannels,
  channelList,
  directList,
  onCreate,
  onRetry,
}: {
  labels: ChatLabels;
  canCreate: boolean;
  failed: boolean;
  loading: boolean;
  empty: boolean;
  hasChannels: boolean;
  channelList(element: HTMLDivElement | null): void;
  directList(element: HTMLDivElement | null): void;
  onCreate(): void;
  onRetry(): void;
}) {
  return (
    <aside className="stelis-chat-sidebar" aria-label={labels.chat}>
      <ChatResizeHandle label={labels.resizeBots} />
      <div className="stelis-chat-sections">
        {hasChannels ? (
          <section className="stelis-chat-section" aria-label={labels.channels}>
            <header className="stelis-chat-header stelis-chat-list-header">
              <strong>{labels.channels}</strong>
            </header>
            <div ref={channelList} className="stelis-chat-bots" />
          </section>
        ) : null}
        <section
          className="stelis-chat-section"
          aria-label={labels.directMessages}
        >
          <header className="stelis-chat-header stelis-chat-list-header">
            <strong>{labels.directMessages}</strong>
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
          <div ref={directList} className="stelis-chat-bots" />
          {empty ? (
            <p className="stelis-chat-empty" role="status">
              {loading ? labels.loading : labels.noBots}
            </p>
          ) : null}
        </section>
      </div>
    </aside>
  );
}

function ChatSettings({
  sections,
  section,
  plugin,
  pluginList,
  sessionType,
  sessionTypes,
  labels,
  onSection,
  onPlugin,
  onSessionType,
  onClose,
}: {
  sections: [SettingsSection, string][];
  section: SettingsSection;
  plugin?: string;
  pluginList: PluginList;
  sessionType?: string;
  sessionTypes: ReturnType<typeof useSessionTypes>;
  labels: ChatLabels;
  onSection(section: SettingsSection): void;
  onPlugin(plugin: string | undefined): void;
  onSessionType(type: string | undefined): void;
  onClose(): void;
}) {
  const editedType =
    section === "sessionTypes"
      ? sessionTypes.types.find((type) => type.id === sessionType)
      : undefined;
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
        {editedType ? (
          <ChatSessionTypeSettings
            key={editedType.id}
            type={editedType}
            labels={labels}
            onBack={() => onSessionType(undefined)}
            onClose={onClose}
            onSaved={(saved) => sessionTypes.saved(editedType.id, saved)}
          />
        ) : (
          <>
            <header className="stelis-chat-header stelis-chat-toolbar">
              {plugin ? (
                <ChatBackButton
                  label={labels.back}
                  onClick={() => onPlugin(undefined)}
                />
              ) : null}
              <div className="stelis-chat-title">
                <strong>
                  {sections.find(([key]) => key === section)?.[1]}
                  {plugin ? ` › ${plugin}` : ""}
                </strong>
              </div>
              <ChatCloseButton label={labels.close} onClick={onClose} />
            </header>
            {section === "sessionTypes" ? (
              <ChatSessionTypeList
                types={sessionTypes.types}
                onSelect={onSessionType}
              />
            ) : (
              <ChatPluginSettings
                list={pluginList}
                labels={labels}
                selected={plugin}
                onSelect={onPlugin}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface BotChatProps extends ChatBot {
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onEdit?(): void;
  onSelect(): void;
  onClose(): void;
  onUnreadChange(key: string, unread: number): void;
}

const readListeners = new Set<() => void>();

function subscribeToReads(listener: () => void) {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

function useOpenedChat(projectedChannelId: string | undefined) {
  const [opened, setOpened] = useState<string>();
  if (opened !== undefined && projectedChannelId === opened) {
    setOpened(undefined);
  }
  return [opened ?? projectedChannelId, setOpened] as const;
}

function useReadCount(
  key: string | undefined,
  visible: boolean,
  arrived: number,
): number {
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
  title = bot,
  avatar,
  emptyMessage = "Message the bot to start a conversation.",
  labels: overrides,
  readStoragePrefix = `stelis.chat.${bot}.read`,
  onEdit,
  ...conversation
}: BotChatProps) {
  const labels = { ...defaultLabels, ...overrides };
  return (
    <Conversation
      {...conversation}
      unreadKey={`bot:${bot}`}
      bot={bot}
      authors={[{ bot, title, avatar }]}
      title={title}
      icon={<ChatAvatar avatar={avatar} title={title} />}
      emptyMessage={emptyMessage}
      placeholder={labels.message}
      labels={labels}
      readStoragePrefix={readStoragePrefix}
      actions={
        onEdit && (
          <Button variant="ghost" type="button" onClick={onEdit}>
            {labels.editBot}
          </Button>
        )
      }
    />
  );
}

interface ChannelMember {
  bot: string;
  title: string;
  avatar?: string | ChatSquishmoji;
  onEdit?(): void;
}

interface ChannelChatProps extends Omit<ChatChannelView, "bots"> {
  members: readonly ChannelMember[];
  labels: ChatLabels;
  sendError?: string;
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onSelect(): void;
  onClose(): void;
  onUnreadChange(key: string, unread: number): void;
}

function ChannelChat({
  channelId,
  name,
  members,
  labels,
  ...conversation
}: ChannelChatProps) {
  return (
    <Conversation
      {...conversation}
      unreadKey={`channel:${channelId}`}
      channelId={channelId}
      authors={members}
      title={name}
      icon={
        <span className="stelis-chat-avatar stelis-chat-channel-icon">
          <HashIcon strokeWidth={1.7} aria-hidden="true" />
        </span>
      }
      detail={members.map((member) => member.title).join(", ")}
      emptyMessage={labels.emptyChannel}
      placeholder={labels.channelMessage.replace("{channel}", () => name)}
      labels={labels}
      readStoragePrefix="stelis.chat.channel.read"
      actions={
        <div
          className="stelis-chat-channel-bots"
          role="group"
          aria-label={labels.channelBots}
        >
          {members.map(({ bot, title, avatar, onEdit }) =>
            onEdit ? (
              <Button
                key={bot}
                variant="ghost"
                type="button"
                className="stelis-chat-channel-bot"
                aria-label={`${title}, ${labels.editBot}`}
                title={labels.editBot}
                onClick={onEdit}
              >
                <ChatAvatar bot={bot} avatar={avatar} title={title} />
                {title}
              </Button>
            ) : (
              <span key={bot} className="stelis-chat-channel-bot">
                <ChatAvatar bot={bot} avatar={avatar} title={title} />
                {title}
              </span>
            ),
          )}
        </div>
      }
    />
  );
}

interface ConversationProps {
  unreadKey: string;
  bot?: string;
  channelId?: string;
  authors?: readonly ChannelMember[];
  workflows?: ChatChannelView["workflows"];
  entries: readonly ChatEntry[];
  catchingUp: boolean;
  thinking?: boolean;
  title: string;
  icon: ReactNode;
  detail?: string;
  actions?: ReactNode;
  emptyMessage: string;
  placeholder: string;
  labels: ChatLabels;
  readStoragePrefix: string;
  openChat?(): Promise<string>;
  onWatch?(): void;
  terminalRunId?: string;
  threadRuns?: Readonly<Record<string, string>>;
  subscriptions?: readonly Subscription[];
  draft?: string;
  onDraftChange?(draft: string): void;
  suggestions?: ChatBot["suggestions"];
  sendError?: string;
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onSelect(): void;
  onClose(): void;
  onUnreadChange(key: string, unread: number): void;
}

function Conversation({
  unreadKey,
  bot,
  channelId: projectedChannelId,
  authors,
  workflows = [],
  entries: projectedEntries,
  catchingUp,
  thinking: running = false,
  title,
  icon,
  detail,
  actions,
  emptyMessage,
  placeholder,
  labels,
  readStoragePrefix,
  openChat: createChat,
  onWatch,
  terminalRunId,
  threadRuns,
  subscriptions,
  draft: controlledDraft,
  onDraftChange,
  suggestions = [],
  sendError,
  visible,
  selected,
  workspace,
  rows,
  onSelect,
  onClose,
  onUnreadChange,
}: ConversationProps) {
  const entries = shownEntries(projectedEntries);
  const topLevel = entries.filter((entry) => entry.threadId === undefined);
  const client = useStelisClient();
  const [channelId, setOpened] = useOpenedChat(projectedChannelId);
  const [openThread, setOpenThread] = useState<string>();
  const [localDraft, setLocalDraft] = useState("");
  const [threadDrafts, setThreadDrafts] = useState<
    Readonly<Record<string, string>>
  >({});
  const root = topLevel.find((entry) => entry.id === openThread);
  const threadRunId = root === undefined ? undefined : threadRuns?.[root.id];

  const workflowRuns = useWorkflows(workflows.length > 0);
  const workflowsIn = (threadId?: string) =>
    channelId === undefined ? undefined : (
      <ChatWorkflows
        place={{ channelId, threadId }}
        workflows={workflows}
        runs={workflowRuns}
        disabled={catchingUp}
        labels={labels}
      />
    );

  const status = useChatStatus(channelId, running);
  const threadStatus = useChatStatus(
    channelId,
    threadRunId !== undefined,
    root?.id,
  );
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId,
    visible,
    entries,
    statuses: [status, threadStatus],
    labels,
  });
  const arrived = entries.filter(
    (entry) => entry.from === "bot" || entry.from === "system",
  ).length;
  const runningTool = topLevel.findLast(
    (entry) => entry.tool?.status === "running",
  );
  const lastMessage = topLevel.findLast(
    (entry) => entry.from !== "tool" && entry.from !== "step",
  );
  const replies = replyCounts(entries);

  const read = useReadCount(
    channelId === undefined ? undefined : `${readStoragePrefix}:${channelId}`,
    visible,
    arrived,
  );
  const unread = Math.max(0, arrived - read);
  useEffect(() => {
    onUnreadChange(unreadKey, unread);
  }, [unreadKey, unread, onUnreadChange]);

  const openChat =
    bot === undefined
      ? undefined
      : async () => {
          const id = createChat
            ? await createChat()
            : (await sendForResult(client, OpenChannel.create({ bot })))
                .channelId;
          setOpened(id);
          return id;
        };

  const statusText = chatStatusText(
    labels,
    catchingUp,
    status.thinking,
    status.activity ?? runningTool?.text,
  );

  const row =
    rows &&
    createPortal(
      <Button
        variant="ghost"
        className="stelis-chat-bot-row"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        {icon}
        <span className="stelis-chat-bot-summary">
          <strong>{title}</strong>
          <span
            className={
              status.thinking
                ? "stelis-chat-preview thinking"
                : "stelis-chat-preview"
            }
          >
            {statusText ??
              detail ??
              (entryText(labels, lastMessage) || emptyMessage)}
          </span>
        </span>
        <UnreadBadge
          className="stelis-chat-row-unread"
          unread={unread}
          label={`${unread} ${labels.unread}`}
        />
      </Button>,
      rows,
    );
  if (!visible || workspace === null) {
    return row;
  }

  const pane = {
    bot,
    authors,
    catchingUp,
    labels,
    sendError,
    sessions,
    runs,
    watch,
    subscriptions,
  };
  return (
    <>
      {row}
      {createPortal(
        <>
          <header className="stelis-chat-header stelis-chat-toolbar">
            {icon}
            <div className="stelis-chat-title">
              <strong>{title}</strong>
              <small role="status">
                <span
                  className={`stelis-chat-dot${status.thinking ? " thinking" : ""}`}
                  aria-hidden="true"
                />
                {statusText ?? labels.idle}
              </small>
            </div>
            {actions}
            {onWatch !== undefined ? (
              <Button variant="ghost" title={labels.terminal} onClick={onWatch}>
                {labels.terminal}
              </Button>
            ) : null}
            <ChatCloseButton label={labels.close} onClick={onClose} />
          </header>
          <ChatPane
            {...pane}
            channelId={channelId}
            entries={topLevel}
            status={status}
            workingRunId={terminalRunId ?? status.runningRunId}
            title={title}
            emptyMessage={emptyMessage}
            placeholder={placeholder}
            draft={controlledDraft ?? localDraft}
            onDraftChange={(value) => {
              setLocalDraft(value);
              onDraftChange?.(value);
            }}
            suggestions={suggestions}
            openChat={openChat}
            replies={replies}
            onOpenThread={setOpenThread}
            workflows={workflowsIn()}
          />
          {root !== undefined && channelId !== undefined ? (
            <aside className="stelis-chat-thread" aria-label={labels.thread}>
              <header className="stelis-chat-header stelis-chat-toolbar">
                <div className="stelis-chat-title">
                  <strong>{labels.thread}</strong>
                </div>
                <ChatCloseButton
                  label={labels.closeThread}
                  onClick={() => setOpenThread(undefined)}
                />
              </header>
              <ChatPane
                {...pane}
                key={root.id}
                channelId={channelId}
                threadId={root.id}
                entries={[
                  root,
                  ...entries.filter((entry) => entry.threadId === root.id),
                ]}
                status={threadStatus}
                workingRunId={threadRunId ?? threadStatus.runningRunId}
                title={labels.thread}
                placeholder={labels.threadMessage}
                draft={threadDrafts[root.id] ?? ""}
                onDraftChange={(value) =>
                  setThreadDrafts((previous) => ({
                    ...previous,
                    [root.id]: value,
                  }))
                }
                workflows={workflowsIn(root.id)}
              />
            </aside>
          ) : null}
          {terminal}
        </>,
        workspace,
      )}
    </>
  );
}

function shownEntries(entries: readonly ChatEntry[]): ChatEntry[] {
  return entries.filter(
    (entry) =>
      entry.from !== "bot" ||
      entry.text.trim().length > 0 ||
      (entry.attachments?.length ?? 0) > 0,
  );
}

function replyCounts(entries: readonly ChatEntry[]): Map<string, number> {
  const replies = new Map<string, number>();
  for (const { threadId, from } of entries) {
    if (
      threadId !== undefined &&
      (from === "user" || from === "bot" || from === "system")
    ) {
      replies.set(threadId, (replies.get(threadId) ?? 0) + 1);
    }
  }
  return replies;
}

function usePaneSupport({
  channelId,
  visible,
  entries,
  statuses,
  labels,
}: {
  channelId: string | undefined;
  visible: boolean;
  entries: readonly ChatEntry[];
  statuses: readonly ReturnType<typeof useChatStatus>[];
  labels: ChatLabels;
}) {
  const sessions = useChatSessions(channelId);
  const [watching, setWatching] = useState<{
    runId: string;
    trigger: HTMLElement;
  }>();
  const watch = (runId: string, trigger: HTMLElement) =>
    setWatching({ runId, trigger });
  const runs = useRuns(
    visible &&
      (statuses.some((status) => status.thinking) ||
        watching !== undefined ||
        entries.some((entry) => entry.runId !== undefined)),
  );
  const live = (runId: string) => runs.get(runId)?.status === "running";
  const terminal =
    watching === undefined ? null : (
      <ChatTerminalModal
        session={sessions.get(watching.runId) ?? { runId: watching.runId }}
        running={live(watching.runId)}
        labels={labels}
        returnFocus={watching.trigger}
        onClose={() => setWatching(undefined)}
      />
    );
  return { sessions, runs, watch, terminal };
}

type RenderChatEntry = (
  entry: ChatEntry,
  index: number,
  entries: readonly ChatEntry[],
) => ReactNode;

export interface ChatWork {
  /** Known once the bot's session has started. */
  bot?: string;
  /** What the bot reports it is doing, such as the tool it is calling. */
  activity?: string;
  runId?: string;
}

export interface ChatConversationHandle {
  /** Puts the cursor in the composer. */
  focus(): void;
}

export interface ChatConversationProps {
  bot: string;
  /** The channel shown; without it, the bot's direct message. */
  channelId?: string;
  /** Shows this message and its replies, and sends into its thread. Without it, the top-level messages. */
  threadId?: string;
  /** Called with a message's id when the user opens its thread; without it, messages offer no thread. */
  onOpenThread?: (messageId: string) => void;
  /** Offers "New session" in the composer's add menu, for a bot that `continuesRootChat`. */
  offerNewSession?: boolean;
  /** Draws an entry in the page's own styles, at the entry's place among the messages. An entry it returns `undefined` for stays a message, as a queued message does unasked, and one it returns `null` for is left out. */
  renderEntry?: RenderChatEntry;
  /** Draws the line shown while a bot works in the page's own styles, in place of the thinking dots. */
  renderStatus?: (work: ChatWork) => ReactNode;
  /** Drawn in the page's own styles at the right of the messages, inside the area that scrolls, where it stays at the top while the messages scroll. */
  aside?: ReactNode;
  /** Drawn in the page's own styles between the messages and the composer. */
  footer?: ReactNode;
  /** A string is drawn in the chat's styles, any other node in the page's own. */
  emptyMessage?: ReactNode;
  labels?: Partial<ChatLabels>;
  ref?: Ref<ChatConversationHandle>;
  /** Sends each message through this in place of the bot's chat, which the conversation then leaves out: for a thread that does not exist yet. */
  onSend?: (content: string) => Promise<void>;
}

/** One conversation of the bot's chat, filling the element it is mounted in. */
export function ChatConversation(props: ChatConversationProps) {
  return (
    <ChatShadow fill>
      <TooltipProvider>
        <EmbeddedConversation key={props.threadId ?? ""} {...props} />
      </TooltipProvider>
    </ChatShadow>
  );
}

function EmbeddedConversation({
  bot,
  channelId: channel,
  threadId,
  onOpenThread,
  offerNewSession,
  renderEntry,
  renderStatus,
  aside,
  footer,
  emptyMessage = "Message the bot to start a conversation.",
  labels: overrides,
  ref,
  onSend,
}: ChatConversationProps) {
  const client = useStelisClient();
  const labels = { ...defaultLabels, ...overrides };
  const projected = useChatBot(bot, threadId, channel);
  const [channelId, setOpened] = useOpenedChat(projected.channelId);
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => box.current?.querySelector("textarea")?.focus(),
  }));
  const inThread = threadId !== undefined || onSend !== undefined;
  const all = onSend === undefined ? shownEntries(projected.entries) : [];
  const root = all.find(
    (entry) => entry.id === threadId && entry.threadId === undefined,
  );
  const entries =
    threadId === undefined
      ? all.filter((entry) => entry.threadId === undefined)
      : [
          ...(root === undefined ? [] : [root]),
          ...all.filter((entry) => entry.threadId === threadId),
        ];
  const threadRunId =
    threadId === undefined ? undefined : projected.threadRuns?.[threadId];
  const status = useChatStatus(
    channelId,
    onSend === undefined &&
      (threadId === undefined
        ? projected.thinking === true
        : threadRunId !== undefined),
    threadId,
  );
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId,
    visible: true,
    entries,
    statuses: [status],
    labels,
  });
  const openChat = async () => {
    const id = (await sendForResult(client, OpenChannel.create({ bot })))
      .channelId;
    setOpened(id);
    return id;
  };
  return (
    <div ref={box} className="stelis-chat-embedded">
      <ChatPane
        bot={bot}
        channelId={channelId}
        threadId={threadId}
        entries={entries}
        status={status}
        workingRunId={
          onSend === undefined
            ? ((threadId === undefined
                ? projected.terminalRunId
                : threadRunId) ?? status.runningRunId)
            : undefined
        }
        catchingUp={projected.catchingUp}
        title={inThread ? labels.thread : bot}
        emptyMessage={emptyMessage}
        placeholder={inThread ? labels.threadMessage : labels.message}
        labels={labels}
        draft={draft}
        onDraftChange={setDraft}
        sessions={sessions}
        runs={runs}
        watch={watch}
        openChat={openChat}
        {...(threadId === undefined && onOpenThread !== undefined
          ? { replies: replyCounts(all), onOpenThread }
          : {})}
        offerNewSession={threadId === undefined && offerNewSession}
        renderEntry={renderEntry}
        renderStatus={renderStatus}
        aside={aside}
        footer={footer}
        onSend={onSend}
        subscriptions={projected.subscriptions}
      />
      {terminal}
    </div>
  );
}

const ASIDE_SLOT = "stelis-chat-aside";
const FOOTER_SLOT = "stelis-chat-footer";
const STATUS_SLOT = "stelis-chat-status";
const EMPTY_SLOT = "stelis-chat-empty";

interface ChatPaneProps {
  bot?: string;
  authors?: readonly ChannelMember[];
  channelId?: string;
  threadId?: string;
  entries: readonly ChatEntry[];
  status: ReturnType<typeof useChatStatus>;
  workingRunId?: string;
  catchingUp: boolean;
  title: string;
  emptyMessage?: ReactNode;
  placeholder: string;
  labels: ChatLabels;
  sendError?: string;
  draft: string;
  onDraftChange(draft: string): void;
  suggestions?: ChatBot["suggestions"];
  sessions: ReadonlyMap<string, ChatSession>;
  runs: ReadonlyMap<string, TerminalRun>;
  watch(runId: string, trigger: HTMLElement): void;
  openChat?(): Promise<string>;
  replies?: ReadonlyMap<string, number>;
  onOpenThread?(threadId: string): void;
  offerNewSession?: boolean;
  renderEntry?: RenderChatEntry;
  renderStatus?: (work: ChatWork) => ReactNode;
  aside?: ReactNode;
  footer?: ReactNode;
  workflows?: ReactNode;
  onSend?(content: string): Promise<void>;
  subscriptions?: readonly Subscription[];
}

function ChatPane({
  bot,
  authors,
  channelId,
  threadId,
  entries,
  status: { thinking, activity, queued },
  workingRunId,
  catchingUp,
  title,
  emptyMessage,
  placeholder,
  labels,
  sendError,
  draft,
  onDraftChange: setDraft,
  suggestions = [],
  sessions,
  runs,
  watch,
  openChat,
  replies,
  onOpenThread,
  offerNewSession,
  renderEntry,
  renderStatus,
  aside,
  footer,
  workflows,
  onSend,
  subscriptions,
}: ChatPaneProps) {
  const client = useStelisClient();
  const host = (useChatPortal().getRootNode() as ShadowRoot).host;
  const answers = new Map<string, ReactNode>();
  entries.forEach((entry, index) => {
    const node = queued.has(entry.id)
      ? undefined
      : renderEntry?.(entry, index, entries);
    if (node !== undefined && node !== false) {
      answers.set(entry.id, node);
    }
  });
  const lock = useRef(false);
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const messages = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const live = (runId: string) => runs.get(runId)?.status === "running";
  const workingCommand =
    workingRunId === undefined
      ? undefined
      : sessionCommand(sessions.get(workingRunId));
  const workingBot =
    workingRunId === undefined ? undefined : sessions.get(workingRunId)?.bot;
  const working =
    thinking && renderStatus !== undefined
      ? renderStatus({
          ...(workingRunId === undefined ? {} : { runId: workingRunId }),
          ...(workingBot === undefined ? {} : { bot: workingBot }),
          ...(activity === undefined ? {} : { activity }),
        })
      : undefined;
  const firstQueued = entries.find((entry) => queued.has(entry.id))?.id;
  const thread = threadId === undefined ? {} : { threadId };
  const sessionStart = entries.findLastIndex(
    (entry) => entry.notice === "new-session",
  );
  const inSession = entries
    .slice(sessionStart + 1)
    .some((entry) => entry.from === "user");

  useEffect(() => {
    messages.current?.scrollTo({ top: messages.current.scrollHeight });
  }, [entries.length, thinking]);

  const drawsEmpty =
    emptyMessage !== undefined &&
    emptyMessage !== null &&
    typeof emptyMessage !== "string";

  const sendsAside = onSend !== undefined;
  useEffect(() => {
    if (threadId !== undefined || sendsAside) {
      textarea.current?.focus();
    }
  }, [threadId, sendsAside]);

  const attachmentCards = (entry: ChatEntry) =>
    entry.attachments?.map((file) => (
      <ChatAttachment
        key={file.attachmentId}
        file={file}
        client={client}
        path={`/api/channels/${encodeURIComponent(channelId ?? "")}/attachments/${encodeURIComponent(file.attachmentId)}`}
        size={fileSize(file.size)}
        labels={labels}
      />
    ));

  const failed = (err: unknown) => setError(reason(err));

  const send = async () => {
    const content = draft.trim();
    if ((content === "" && files.length === 0) || lock.current || catchingUp) {
      return;
    }
    lock.current = true;
    setSending(true);
    try {
      if (onSend !== undefined) {
        await onSend(content);
      } else {
        const id = channelId ?? (await openChat!());
        if (files.length > 0) {
          const query =
            threadId === undefined
              ? ""
              : `?threadId=${encodeURIComponent(threadId)}`;
          await client.postForm(
            `/api/channels/${encodeURIComponent(id)}/messages${query}`,
            messageForm(content, files),
          );
        } else {
          await sendForResult(
            client,
            SendChannelMessage.create({
              bot,
              channelId: id,
              content,
              ...thread,
            }),
          );
        }
      }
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
    if (channelId === undefined) {
      return;
    }
    try {
      await sendForResult(client, StopChannel.create({ channelId, ...thread }));
      setError(undefined);
    } catch (err) {
      failed(err);
    }
  };

  const resetSession = async () => {
    if (channelId === undefined) {
      return;
    }
    try {
      await sendForResult(client, ResetChannelSession.create({ channelId }));
      setError(undefined);
    } catch (err) {
      failed(err);
    }
  };

  const reopen = async (runId: string, trigger: HTMLElement) => {
    try {
      await sendForResult(client, ReopenRun.create({ runId }));
      setError(undefined);
      watch(runId, trigger);
    } catch (err) {
      failed(err);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void send();
    }
  };

  const sessionMenu = (runId: string) => (
    <SessionMenu
      live={live(runId)}
      reopenable={
        sessions.get(runId)?.reopenable === true ||
        runs.get(runId)?.reopenable === true
      }
      labels={labels}
      onAttach={(trigger) => watch(runId, trigger)}
      onReopen={(trigger) => void reopen(runId, trigger)}
    />
  );

  const unheard = (entry: ChatEntry) => {
    const bots = unnotified(entry, subscriptions);
    return bots === undefined ? undefined : (
      <p className="stelis-chat-unnotified" role="note">
        {labels.nobodyNotified.replace("{bots}", () =>
          mentionList(bots, labels.or),
        )}
      </p>
    );
  };

  const message = (entry: ChatEntry) =>
    answers.get(entry.id) === null ? null : answers.has(entry.id) ? (
      unheard(entry) === undefined ? (
        <slot key={entry.id} name={entry.id} />
      ) : (
        <div key={entry.id} className="stelis-chat-message user">
          <slot name={entry.id} />
          {unheard(entry)}
        </div>
      )
    ) : entry.notice === "new-session" ? (
      <div
        key={entry.id}
        role="separator"
        aria-label={labels.newSessionDivider}
        className="stelis-chat-divider"
      >
        <span>{labels.newSessionDivider}</span>
      </div>
    ) : queued.has(entry.id) ? (
      <div key={entry.id} className="stelis-chat-queued">
        <div className="stelis-chat-bubble user">
          {entryText(labels, entry)}
          {attachmentCards(entry)}
        </div>
        <small>
          {labels.queued}
          {entry.id === firstQueued ? (
            <Button
              variant="ghost"
              type="button"
              onClick={() => void interrupt()}
            >
              {labels.interrupt}
            </Button>
          ) : null}
        </small>
      </div>
    ) : entry.step !== undefined ? (
      <ChatStep key={entry.id} step={entry.step} labels={labels} />
    ) : entry.from === "user" || entry.from === "bot" ? (
      <ChatMessage
        key={entry.id}
        from={entry.from}
        text={entryText(labels, entry) ?? ""}
        completion={entry.notice === "session-finished"}
        attachments={attachmentCards(entry)}
        replies={replies?.get(entry.id) ?? 0}
        labels={labels}
        session={
          entry.from === "bot" && entry.runId !== undefined
            ? sessionMenu(entry.runId)
            : undefined
        }
        notice={unheard(entry)}
        onOpenThread={onOpenThread && (() => onOpenThread(entry.id))}
      />
    ) : (
      <div key={entry.id} className={`stelis-chat-text ${entry.from}`}>
        {entryText(labels, entry)}
        {entry.from === "system" ? (
          <RepliesLink
            replies={replies?.get(entry.id) ?? 0}
            labels={labels}
            onOpenThread={onOpenThread && (() => onOpenThread(entry.id))}
          />
        ) : null}
      </div>
    );

  const entryRow = (row: EntryRow) =>
    Array.isArray(row) ? (
      <ChatTools
        key={row[0]!.id}
        tools={row}
        running={
          row.some(({ tool }) => tool.status === "running") ||
          (thinking && row.at(-1) === entries.at(-1))
        }
        labels={labels}
      />
    ) : (
      message(row)
    );

  const turnBubble = (turn: ChatTurn) =>
    turn.rows.every(
      (row) => !Array.isArray(row) && answers.get(row.id) === null,
    ) ? null : turn.rows.some(
        (row) =>
          !Array.isArray(row) && row.from === "bot" && answers.has(row.id),
      ) ? (
      <Fragment key={turn.id}>{turn.rows.map(entryRow)}</Fragment>
    ) : (
      <ChatTurnBubble
        key={turn.id}
        author={
          authors?.find((member) => member.bot === turn.author) ?? {
            bot: turn.author,
            title: turn.author,
          }
        }
      >
        {turn.rows.map(entryRow)}
      </ChatTurnBubble>
    );

  const rows = (list: readonly ChatEntry[]) =>
    chatRows(list, answers, bot).map((row) =>
      isTurn(row) ? turnBubble(row) : entryRow(row),
    );

  const earlier = Math.max(sessionStart, 0);
  const session = (
    <>
      {rows(entries.slice(earlier))}
      {working !== undefined ? (
        <slot name={STATUS_SLOT} />
      ) : thinking ? (
        <ChatTyping
          labels={labels}
          activity={activity}
          runId={workingRunId}
          command={workingCommand}
          live={workingRunId !== undefined && live(workingRunId)}
          onWatch={watch}
        />
      ) : null}
    </>
  );

  const log = (
    <div
      className="stelis-chat-messages"
      role="log"
      aria-label={title}
      ref={aside === undefined ? messages : undefined}
    >
      {entries.length === 0 ? (
        <p className="stelis-chat-empty">
          {drawsEmpty ? <slot name={EMPTY_SLOT} /> : emptyMessage}
        </p>
      ) : null}
      {rows(entries.slice(0, earlier))}
      {sessionStart === -1 ? (
        session
      ) : (
        <div className="stelis-chat-session">{session}</div>
      )}
    </div>
  );

  return (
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
      {aside === undefined ? (
        log
      ) : (
        <div className="stelis-chat-scroller" ref={messages}>
          {log}
          <div className="stelis-chat-aside">
            <slot name={ASIDE_SLOT} />
          </div>
        </div>
      )}

      {workflows}
      {footer === undefined ? null : <slot name={FOOTER_SLOT} />}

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
            setFiles((previous) => [
              ...previous,
              ...Array.from(event.dataTransfer.files),
            ]);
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
          onRemove={(index) =>
            setFiles((previous) => previous.filter((_, i) => i !== index))
          }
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
        {onSend === undefined ? (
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
            <DropdownMenuContent
              side="top"
              align="start"
              aria-label={labels.addToMessage}
            >
              <DropdownMenuItem onClick={() => fileInput.current?.click()}>
                <PaperclipIcon aria-hidden="true" />
                {labels.attachFiles}
              </DropdownMenuItem>
              {offerNewSession ? (
                <DropdownMenuItem
                  disabled={!inSession}
                  onClick={() => void resetSession()}
                >
                  <MessageSquarePlusIcon aria-hidden="true" />
                  {labels.newSession}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Textarea
          ref={textarea}
          rows={1}
          aria-label={placeholder}
          placeholder={placeholder}
          disabled={sending}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button
          type="submit"
          disabled={
            sending || catchingUp || (draft.trim() === "" && files.length === 0)
          }
        >
          {labels.send}
        </Button>
      </form>
      {createPortal(
        <ChatPortalContext.Provider value={null}>
          {[...answers].map(
            ([id, node]) =>
              node !== null && (
                <div key={id} slot={id}>
                  {node}
                </div>
              ),
          )}
          {aside === undefined ? null : <div slot={ASIDE_SLOT}>{aside}</div>}
          {footer === undefined ? null : <div slot={FOOTER_SLOT}>{footer}</div>}
          {working === undefined ? null : (
            <div slot={STATUS_SLOT}>{working}</div>
          )}
          {drawsEmpty && entries.length === 0 ? (
            <div slot={EMPTY_SLOT}>{emptyMessage}</div>
          ) : null}
        </ChatPortalContext.Provider>,
        host,
      )}
    </div>
  );
}

function ChatMessage({
  from,
  text,
  completion,
  attachments,
  replies,
  labels,
  session,
  notice,
  onOpenThread,
}: {
  from: "user" | "bot";
  text: string;
  completion: boolean;
  attachments: ReactNode;
  replies: number;
  labels: ChatLabels;
  session?: ReactNode;
  notice?: ReactNode;
  onOpenThread?(): void;
}) {
  const thread = (
    <RepliesLink
      replies={replies}
      labels={labels}
      onOpenThread={onOpenThread}
    />
  );
  const actions = (
    <div className="stelis-chat-message-actions">
      {text.trim() === "" ? null : (
        <CopyMessageAction text={text} labels={labels} />
      )}
      {onOpenThread !== undefined ? (
        <ChatMessageAction label={labels.replyInThread} onClick={onOpenThread}>
          <MessageSquareReplyIcon className="st:size-4" aria-hidden="true" />
        </ChatMessageAction>
      ) : null}
      {session}
    </div>
  );
  return (
    <div className={`stelis-chat-message ${from}`}>
      <div
        className={
          from === "user"
            ? "stelis-chat-bubble user"
            : `stelis-chat-text bot${completion ? " stelis-chat-completion" : ""}`
        }
      >
        {text}
        {attachments}
      </div>
      <div className="stelis-chat-message-footer">
        {from === "user" ? actions : thread}
        {from === "user" ? thread : actions}
      </div>
      {notice}
    </div>
  );
}

function unnotified(
  entry: ChatEntry,
  subscriptions: readonly Subscription[] | undefined,
): string[] | undefined {
  if (
    entry.from !== "user" ||
    entry.mentions !== undefined ||
    subscriptions === undefined ||
    subscriptions.length === 0 ||
    subscriptions.some(({ notify }) => notify === "all")
  ) {
    return undefined;
  }
  return subscriptions.map(({ bot }) => bot);
}

function mentionList(bots: readonly string[], or: string): string {
  const named = bots.map((bot) => `@${bot}`);
  const last = named.pop()!;
  return named.length === 0 ? last : `${named.join(", ")} ${or} ${last}`;
}

function RepliesLink({
  replies,
  labels,
  onOpenThread,
}: {
  replies: number;
  labels: ChatLabels;
  onOpenThread?(): void;
}) {
  return replies > 0 && onOpenThread !== undefined ? (
    <Button
      variant="ghost"
      type="button"
      className="stelis-chat-replies"
      onClick={onOpenThread}
    >
      {`${replies} ${replies === 1 ? labels.reply : labels.replies}`}
    </Button>
  ) : null;
}

function ChatMessageAction({
  label,
  hint = label,
  outcome,
  onClick,
  children,
}: {
  label: string;
  hint?: string;
  outcome?: "copied" | "failed";
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={label}
            data-outcome={outcome}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

const COPY_FEEDBACK_MS = 2000;

function CopyMessageAction({
  text,
  labels,
}: {
  text: string;
  labels: ChatLabels;
}) {
  const [result, setResult] = useState<{ outcome: "copied" | "failed" }>();
  useEffect(() => {
    if (result === undefined) {
      return;
    }
    const timer = setTimeout(() => setResult(undefined), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [result]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ outcome: "copied" });
    } catch {
      setResult({ outcome: "failed" });
    }
  };
  const outcome = result?.outcome;
  const report =
    outcome === undefined
      ? undefined
      : outcome === "copied"
        ? labels.copied
        : labels.copyFailed;
  const Mark =
    outcome === undefined ? CopyIcon : outcome === "copied" ? CheckIcon : XIcon;
  return (
    <>
      <ChatMessageAction
        label={labels.copyMessage}
        hint={report}
        outcome={outcome}
        onClick={() => void copy()}
      >
        <Mark className="st:size-4" aria-hidden="true" />
      </ChatMessageAction>
      <span role="status" className="st:sr-only">
        {report}
      </span>
    </>
  );
}

function entryText(labels: ChatLabels, entry?: ChatEntry) {
  return entry?.status === "failed"
    ? labels.failed
    : entry?.notice === "new-session"
      ? labels.newSessionDivider
      : entry?.text;
}

function chatStatusText(
  labels: ChatLabels,
  catchingUp: boolean,
  thinking: boolean,
  activity: string | undefined,
): string | undefined {
  if (catchingUp) {
    return labels.loading;
  }
  if (!thinking) {
    return undefined;
  }
  return activity ?? labels.thinking;
}

function sessionCommand(session?: { command?: string }): string | undefined {
  return session?.command?.replace(/\s+/g, " ").trim() || undefined;
}

function ChatAvatar({
  bot,
  avatar,
  title,
}: {
  bot?: string;
  avatar?: string | ChatSquishmoji;
  title: string;
}) {
  return (
    <span
      className="stelis-chat-avatar"
      aria-hidden="true"
      style={
        avatar || bot === undefined
          ? undefined
          : {
              backgroundColor: `hsl(${botHue(bot)}, 55%, 42%)`,
              color: "#fff",
            }
      }
    >
      {typeof avatar === "string" ? (
        <img src={avatar} alt="" />
      ) : avatar ? (
        <Squishmoji
          {...avatar}
          size="100%"
          className="stelis-chat-squishmoji"
          animOnHover
        />
      ) : (
        initials(title)
      )}
    </span>
  );
}

function initials(title: string): string {
  const words = title.trim().split(/[\s_-]+/);
  const letters =
    words.length > 1
      ? words.map((word) => word.charAt(0)).join("")
      : title.trim();
  return letters.slice(0, 2).toLocaleUpperCase();
}

function botHue(bot: string): number {
  let hash = 0;
  for (const char of bot) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return hash % 360;
}

type ToolEntry = ChatEntry & { tool: ChatToolCall };

function isToolEntry(entry: ChatEntry): entry is ToolEntry {
  return entry.tool !== undefined;
}

type EntryRow = ChatEntry | ToolEntry[];

interface ChatTurn {
  id: string;
  author: string;
  runId?: string;
  rows: EntryRow[];
}

function isTurn(row: EntryRow | ChatTurn): row is ChatTurn {
  return !Array.isArray(row) && "rows" in row;
}

function pushRow(
  rows: (EntryRow | ChatTurn)[],
  entry: ChatEntry,
  answers: ReadonlyMap<string, ReactNode>,
) {
  const last = rows.at(-1);
  if (!isToolEntry(entry) || answers.has(entry.id)) {
    rows.push(entry);
  } else if (Array.isArray(last)) {
    last.push(entry);
  } else {
    rows.push([entry]);
  }
}

function chatRows(
  entries: readonly ChatEntry[],
  answers: ReadonlyMap<string, ReactNode>,
  bot?: string,
): (EntryRow | ChatTurn)[] {
  const rows: (EntryRow | ChatTurn)[] = [];
  const turns = new Map<string, ChatTurn>();
  for (const entry of entries) {
    const author =
      entry.from === "bot" || entry.from === "tool"
        ? (entry.authorId ?? bot)
        : undefined;
    if (author === undefined) {
      pushRow(rows, entry, answers);
      continue;
    }
    const last = rows.at(-1);
    const turn =
      entry.runId === undefined
        ? last !== undefined &&
          isTurn(last) &&
          last.runId === undefined &&
          last.author === author
          ? last
          : undefined
        : turns.get(entry.runId);
    if (turn !== undefined) {
      pushRow(turn.rows, entry, answers);
      continue;
    }
    const started: ChatTurn = {
      id: entry.id,
      author,
      ...(entry.runId === undefined ? {} : { runId: entry.runId }),
      rows: [],
    };
    pushRow(started.rows, entry, answers);
    if (entry.runId !== undefined) {
      turns.set(entry.runId, started);
    }
    rows.push(started);
  }
  return rows;
}

function ChatTurnBubble({
  author,
  children,
}: {
  author: Pick<ChannelMember, "bot" | "title" | "avatar">;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={author.title} className="stelis-chat-turn">
      <div className="stelis-chat-author">
        <ChatAvatar
          bot={author.bot}
          avatar={author.avatar}
          title={author.title}
        />
        <strong>{author.title}</strong>
      </div>
      <div className="stelis-chat-turn-body">{children}</div>
    </div>
  );
}

function ChatTools({
  tools,
  running,
  labels,
}: {
  tools: readonly ToolEntry[];
  running: boolean;
  labels: ChatLabels;
}) {
  const [open, setOpen] = useState<boolean>();
  const failed = tools.some(({ tool }) => tool.status === "failed");
  const count = String(tools.length);
  const title = running
    ? tools.length === 1
      ? labels.oneToolRunning
      : labels.toolsRunning.replace("{count}", count)
    : tools.length === 1
      ? labels.oneToolRan
      : labels.toolsRan.replace("{count}", count);
  return (
    <Trace className="stelis-chat-tools">
      <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine
            status={running ? "running" : failed ? "error" : undefined}
          >
            <TraceIcon>
              <WrenchIcon />
            </TraceIcon>
            <TraceTitle>{title}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted>
          <Trace>
            {tools.map((entry) => (
              <ChatToolLine key={entry.id} entry={entry} labels={labels} />
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function ChatToolLine({
  entry: { text, tool },
  labels,
}: {
  entry: ToolEntry;
  labels: ChatLabels;
}) {
  const title =
    tool.status === "running"
      ? labels.toolRunning
      : tool.status === "failed"
        ? labels.toolFailed
        : labels.toolDone;
  const line = (
    <TraceLine
      status={
        tool.status === "running"
          ? "running"
          : tool.status === "failed"
            ? "error"
            : undefined
      }
      title={text}
    >
      <TraceIcon>
        {tool.status === "running" ? (
          <LoaderCircleIcon className="st:animate-spin" />
        ) : tool.status === "failed" ? (
          <CircleXIcon />
        ) : (
          <CircleCheckIcon />
        )}
      </TraceIcon>
      <TraceTitle>{title.replace("{tool}", () => text)}</TraceTitle>
    </TraceLine>
  );
  if (tool.output === undefined || tool.output.trim() === "") {
    return line;
  }
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <CodeBlock
          size="sm"
          variant={tool.status === "failed" ? "destructive" : "default"}
        >
          <CodeBlockContent wrap className="st:max-h-60">
            {tool.output}
          </CodeBlockContent>
        </CodeBlock>
      </TraceCollapsibleContent>
    </TraceCollapsible>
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
    <div className="stelis-chat-status-line">
      <span className="stelis-chat-typing">{activity ?? labels.thinking}</span>
      {runId !== undefined ? (
        <Button
          variant="ghost"
          size="icon-sm"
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
