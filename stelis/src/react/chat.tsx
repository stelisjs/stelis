import {
  fieldOptionsLabels,
  type FieldOptionsLabels,
} from "./chat-field-options.js";
import filterVintageIcon from "@iconify-icons/ic/baseline-filter-vintage";
import { Icon } from "@iconify/react";
import {
  ArrowUpIcon,
  BotIcon,
  BotMessageSquareIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  HashIcon,
  LoaderCircleIcon,
  MessageSquarePlusIcon,
  PaperclipIcon,
  PlusIcon,
  ReplyIcon,
  SettingsIcon,
  WorkflowIcon,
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
import { Badge } from "./ui/badge.js";
import { Button } from "./ui/button.js";
import { cn } from "./ui/utils.js";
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
import { MentionList, namedMentions, useMentions } from "./chat-mentions.js";
import {
  botColor,
  BotNote,
  Comment,
  SystemNote,
  TopicNote,
  UserNote,
  WorkNote,
  type BotNoteSession,
  type NoteAuthor,
} from "./chat-notes.js";
import { noteAfter, noteBefore, toolsBefore } from "./chat-note-order.js";
import { StageAttention } from "../core/system/events/stelis-events.js";
import {
  FolderPicker,
  folderLabels,
  type FolderLabels,
  type PickFolder,
} from "./chat-bot-folder.js";
import { stepLineLabels, type StepLineLabels } from "./step-line.js";
import {
  botTriggerLabels,
  type BotTriggerLabels,
} from "./chat-bot-triggers.js";
import { Textarea } from "./ui/textarea.js";
import type {
  ChatScreen,
  ChatState,
  SettingsSection,
} from "../core/system/ui/chat-navigation.js";
import { chatStore } from "./chat-store.js";
import { ChatThreads, ThreadNote } from "./chat-threads.js";
import { sidePanelLabels, type SidePanelLabels } from "./chat-side-panel.js";
import { threadLabels, type ThreadLabels } from "./chat-thread-labels.js";
import { useStelisClient } from "./provider.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { SessionMenu, TerminalIcon, useRuns } from "./chat-session.js";
import type { TerminalRun } from "./client.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { useChatSessions } from "./chat-sessions.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import { useChatStatus } from "./chat-status.js";
import {
  useBotProfiles,
  useChatBot,
  useChatBots,
  type ChatChannelView,
} from "./chat-bots.js";
import { ChatCreateBot } from "./chat-create-bot.js";
import {
  ChatPreferences,
  preferenceLabels,
  useShowSystemMessages,
  type PreferenceLabels,
} from "./chat-preferences.js";
import { ChatCreateChannel } from "./chat-create-channel.js";
import {
  needingUser,
  useWorkflowList,
  useWorkflows,
  workflowLabels,
  type WorkflowLabels,
} from "./chat-workflows.js";
import {
  ChatWorkflowsScreen,
  type StageNotices,
} from "./chat-workflows-screen.js";
import { ChatDock, dockLabels, type DockLabels } from "./chat-dock.js";
import type { ChatSquishmoji } from "./chat-bot-avatars.js";
import { Squishmoji } from "./squishmoji/squishmoji.js";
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
  type ChatView,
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
    PreferenceLabels,
    FieldOptionsLabels,
    StepLineLabels,
    WorkflowLabels,
    DockLabels,
    ThreadLabels,
    SidePanelLabels,
    FolderLabels,
    BotTriggerLabels {
  chat: string;
  settings: string;
  navigation: string;
  botAvatar: string;
  editBot: string;
  closeSettings: string;
  editBotFailed: string;
  botPrompt: string;
  botPromptHelp: string;
  botPlugins: string;

  create: string;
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
  botSettingRequired: string;
  createBotFailed: string;
  botTemplatesFailed: string;
  retryBotTemplates: string;

  newChannel: string;
  createChannel: string;
  creatingChannel: string;
  createChannelHelp: string;
  channelName: string;
  notifyAll: string;
  notifyMentions: string;
  channelNotify: string;
  createChannelFailed: string;

  loading: string;
  thinking: string;
  idle: string;
  failed: string;
  terminal: string;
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
  publicChannels: string;
  channelBots: string;
  channelMessage: string;
  emptyChannel: string;
  comment: string;
  noComments: string;
  searchBots: string;
  noBots: string;
  noMatches: string;
  resizeBots: string;
  back: string;
  reply: string;
  /** Names the message a reply quotes. */
  inReplyTo: string;
  /** `{author}` is replaced with who wrote the message the draft replies to. */
  replyingTo: string;
  /** Who wrote a message of the user's own, in `replyingTo`. */
  you: string;
  commentAuthor: string;
  cancelReply: string;
  newSession: string;
  newSessionDivider: string;
  /** `{bots}` is replaced with the channel's bots, as `@Scout, @Hunter or @Quill`. */
  nobodyNotified: string;
  nobodyInChannel: string;
  mentionBots: string;
  messageOptions: string;
  usedTools: string;
  hideUsedTools: string;
  topic: string;
  showTopic: string;
  hideTopic: string;
  /** The session a bot works in, after the name of its CLI when the session shows it. */
  workSession: string;
  inProgress: string;
  or: string;
}

export const defaultLabels: ChatLabels = {
  chat: "Chat",
  settings: "Settings",
  ...pluginSettingsLabels,
  ...preferenceLabels,
  ...fieldOptionsLabels,
  ...stepLineLabels,
  ...workflowLabels,
  ...dockLabels,
  ...threadLabels,
  ...sidePanelLabels,
  ...folderLabels,
  navigation: "Stelis",
  botAvatar: "Avatar",
  editBot: "Settings",
  closeSettings: "Close settings",
  editBotFailed: "Could not save the bot. Try again.",
  botPrompt: "Profile prompt",
  botPromptHelp:
    "Leave it empty and the bot asks you what it should do, then writes its profile. Ask the bot to change its profile at any time.",
  botPlugins: "Plugins",
  ...botTriggerLabels,

  create: "Create",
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
  botSettingRequired: "Choose one.",
  createBotFailed: "Could not create the bot. Try again.",
  botTemplatesFailed: "Could not load bot templates.",
  retryBotTemplates: "Retry",

  newChannel: "New channel",
  createChannel: "Create channel",
  creatingChannel: "Creating…",
  createChannelHelp: "Name the channel and choose the bots in it.",
  channelName: "Channel",
  notifyAll: "Every message",
  notifyMentions: "Only when mentioned",
  channelNotify: "Notify",
  createChannelFailed: "Could not create the channel. Try again.",

  loading: "loading…",
  thinking: "thinking…",
  idle: "idle",
  failed: "The bot could not finish. Send a message to try again.",
  terminal: "terminal",
  close: "close chat",
  open: "open chat",
  unread: "unread",
  viewImage: "View image",
  closeImage: "Close image",
  session: "Session",
  botSession: "Bot session",
  step: "step",
  running: "running",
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
  publicChannels: "Public channels",
  channelBots: "Bots in this channel",
  channelMessage: "Message {channel}…",
  emptyChannel: "No messages in this channel yet.",
  comment: "Write a comment…",
  noComments: "No comments yet.",
  searchBots: "Search bots",
  noBots: "No bots available.",
  noMatches: "No bots found.",
  resizeBots: "Resize bots panel",
  back: "Back",
  reply: "Reply",
  inReplyTo: "In reply to",
  replyingTo: "Replying to {author}",
  you: "yourself",
  commentAuthor: "You",
  cancelReply: "Cancel reply",
  newSession: "New session",
  newSessionDivider: "New session from here",
  nobodyNotified: "Nobody was notified. Mention {bots}.",
  nobodyInChannel: "Nobody was notified. Mention a bot to add it.",
  mentionBots: "Bots to mention",
  messageOptions: "Message options",
  usedTools: "Used tools",
  hideUsedTools: "Hide used tools",
  topic: "Topic",
  showTopic: "Show more",
  hideTopic: "Show less",
  workSession: "session",
  inProgress: "in progress…",
  or: "or",
};

export interface ChatBot {
  bot: string;
  channelId?: string;
  entries: readonly ChatEntry[];
  catchingUp: boolean;
  thinking?: boolean;
  title?: string;
  /** What the bot does, in a few words. */
  description?: string;
  /** An image URL, or the squishmoji to draw, for the bot list and conversation header. Defaults to initials. */
  avatar?: string | ChatSquishmoji;
  emptyMessage?: string;
  labels?: Partial<ChatLabels>;
  /** Override chat creation for apps that reuse a shared conversation. */
  openChat?(): Promise<string>;
  onWatch?(): void;
  /** The run doing this bot's work. Offered beside the thinking dots once it is available. */
  terminalRunId?: string;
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
  suggestions?: ChatBot["suggestions"];
  emptyMessage?: string;
  sendError?: string;
  /** Draws an entry in the page's own styles, at the entry's place among the messages. An entry it returns `undefined` for stays a message, as a queued message does unasked, and one it returns `null` for is left out. */
  renderEntry?: RenderChatEntry;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Draws the column of screens (Chat, Workflows, Settings). Defaults to `true`. */
  navigation?: boolean;
  /**
   * With `launcher="page"` and one `bot`: draws that bot's conversation with the threads opened
   * from it in a panel at its right, in place of the list of bots and channels.
   */
  threads?: boolean;
  /** Called once the chat has loaded and each time the open chat shows something else. */
  onShow?(shown: ChatShown): void;
  /**
   * `button` floats the launcher over the bottom-right corner. `bar` renders a status bar where
   * the chat is placed, with the stelis version on the left and the launcher on the right; the
   * `statusBar` of the UI's entry in `config.ui` sets its look. `none` renders no launcher, for
   * an app that opens the chat with `open`. `page` fills the element it is mounted in with the
   * chat, with no launcher, dialog or close buttons. `dock` keeps chat windows of channels in the
   * bottom-right corner, opened with `stelis.OpenChatWindow`, each of which expands into the
   * dialog, and opens the window of a bot's direct message when the bot writes there about a
   * workflow. Defaults to `button`.
   */
  launcher?: "button" | "bar" | "none" | "page" | "dock";
  labels?: Partial<ChatLabels>;
  /** Offers a folder picker beside the folder field of a bot's form, with typing a path as the other way. It resolves to the folder's full path, or to `undefined` when the person cancels. */
  pickFolder?: PickFolder;
}

/**
 * What the chat shows. A direct message has `bot`, and `channelId` once it has a channel; a
 * channel has only `channelId`; neither is set when no conversation is picked. `settings` is the
 * bot whose settings are open.
 */
export type ChatShown =
  | { screen: "chat"; channelId?: string; bot?: string }
  | { screen: "chat"; form: "new-bot" | "new-channel" }
  | { screen: "chat"; settings: string }
  | { screen: "workflows" | "settings" };

/** Given no `bot` and no `bots`, the chat shows the server's bots and offers to make one. */
export type ChatProps = ChatWidgetProps &
  (ChatBot | { bots: readonly ChatBot[] } | {});

/**
 * Chat includes its own styles and isolates all content in a shadow root. The
 * `stelis.ShowChat` and `stelis.CloseChat` UI commands navigate it.
 */
export function Chat(props: ChatProps) {
  return (
    <ChatShadow
      inline={props.launcher === "bar"}
      fill={props.launcher === "page"}
    >
      <chatStore.StoreProvider>
        {props.threads && props.launcher === "page" && "bot" in props ? (
          <ChatThreads {...props} />
        ) : (
          <FolderPicker.Provider value={props.pickFolder}>
            <ChatWidget {...props} />
          </FolderPicker.Provider>
        )}
      </chatStore.StoreProvider>
    </ChatShadow>
  );
}

function ChatWidget(props: ChatProps) {
  const configuredBots = configuredBotsOf(props);
  const labels = { ...defaultLabels, ...props.labels };
  const view = chatStore.useStore();
  const {
    ShowChat,
    CloseChat,
    OpenChatWindow,
    ShowChatAttention,
    MinimizeChatWindow,
    CloseChatWindow,
  } = chatStore.useCommands();
  const page = props.launcher === "page";
  const dock = props.launcher === "dock";
  const requestedOpen = page || props.open;
  const open = requestedOpen ?? view.open;
  const { screen } = view;
  const listsServerBots = !("bot" in props) && !("bots" in props);
  const serverBotsShown = listsServerBots || dock;
  const serverBots = useChatBots(serverBotsShown, open);
  const profiles = useBotProfiles();
  const workflows = useWorkflowList(open || dock);
  const { runs: workflowRuns, catchingUp: workflowsCatchingUp } = useWorkflows(
    workflows.length > 0,
  );
  const bots = [
    ...configuredBots,
    ...serverBots.bots.filter(
      (bot) => !configuredBots.some((entry) => entry.bot === bot.bot),
    ),
  ];
  const screens: [ChatScreen, string, LucideIcon][] = [
    ["chat", labels.chat, BotMessageSquareIcon],
    ["workflows", labels.workflows, WorkflowIcon],
    ["settings", labels.settings, SettingsIcon],
  ];
  const { section, plugin } = view.settings;
  const sections: [SettingsSection, string][] = [
    ["plugins", labels.plugins],
    ["chat", labels.chatSettings],
  ];
  const pluginList = usePluginList(open);
  const attention = pluginList.plugins?.filter(pluginNeedsSettings).length ?? 0;
  const { newBot, newChannel } = view.chat;
  const creating = newBot || newChannel;
  const selection = useSavedSelection(view.chat);
  const selected = selection.bot;
  const channels = serverBots.channels;
  const privateChannels = channels.filter((channel) => !channel.public);
  const publicChannels = channels
    .filter((channel) => channel.public)
    .sort(
      (a, b) => (b.lastMessagePosition ?? 0) - (a.lastMessagePosition ?? 0),
    );
  const waiting = workflows.reduce(
    (total, { id }) => total + needingUser(workflowRuns, id),
    0,
  );
  const directs: ChatChannelView[] = serverBots.bots.flatMap((bot) =>
    bot.channelId === undefined
      ? []
      : [
          {
            channelId: bot.channelId,
            name: bot.title,
            bots: [bot.bot],
            direct: true as const,
            entries: bot.entries,
            catchingUp: bot.catchingUp,
            ...(bot.thinking === undefined ? {} : { thinking: bot.thinking }),
            ...(bot.terminalRunId === undefined
              ? {}
              : { terminalRunId: bot.terminalRunId }),
            ...(bot.subscriptions === undefined
              ? {}
              : { subscriptions: bot.subscriptions }),
          },
        ],
  );
  const unanswered = directs.flatMap((channel) => {
    const id = workflowNotice(channel.entries);
    return id === undefined || channel.catchingUp
      ? []
      : [{ channel: channel.channelId, id }];
  });
  useEffect(() => {
    if (!dock) {
      return;
    }
    for (const notice of unanswered) {
      if (!view.noticed.includes(notice.id)) {
        ShowChatAttention(notice);
      }
    }
  }, [dock, unanswered.map(({ id }) => id).join(), view.noticed]);
  const unselected =
    selection.channel === undefined && selection.bot === undefined;
  const currentChannel = unselected
    ? privateChannels[0]
    : channels.find((channel) => channel.channelId === selection.channel);
  const current =
    selection.channel === undefined
      ? (bots.find((bot) => bot.bot === selected) ??
        (currentChannel === undefined ? bots[0] : undefined))
      : undefined;
  const liveEdit =
    view.chat.settings && selected ? serverBots.editable[selected] : undefined;
  const [edited, setEdited] = useState(liveEdit);
  if (liveEdit?.id !== edited?.id) {
    setEdited(liveEdit);
  }
  const editing = liveEdit && edited?.id === liveEdit.id ? edited : liveEdit;
  const settingsFor = editing ? selected : undefined;
  const active = creating ? undefined : current;
  const activeBot = active?.bot;
  const activeChannel = creating ? undefined : currentChannel;
  const activeChannelId = activeChannel?.channelId;
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  const [directRows, setDirectRows] = useState<HTMLDivElement | null>(null);
  const [channelRows, setChannelRows] = useState<HTMLDivElement | null>(null);
  const [publicRows, setPublicRows] = useState<HTMLDivElement | null>(null);
  const [publicToggled, togglePublic] = usePublicChannelsOpen();
  const publicOpen = publicToggled || activeChannel?.public === true;
  const shownPublicRows = publicOpen ? publicRows : null;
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
  ].reduce((total, key) => total + (unreadByKey[key] ?? 0), waiting);
  const showBot = (bot?: string) => ShowChat({ screen: "chat", bot });
  const showRun = (workflow: string, run: string) =>
    ShowChat({ screen: "workflows", workflow, run });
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
    serverBots.editable[bot]
      ? () =>
          settingsFor === bot
            ? backFromForm(bot)
            : ShowChat({ screen: "chat", bot, channel, settings: true })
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
  const [loaded, setLoaded] = useState(false);
  if (
    !loaded &&
    (!serverBotsShown || (!serverBots.loading && !serverBots.catchingUp))
  ) {
    setLoaded(true);
  }
  const shown =
    open && loaded
      ? chatShown(view, settingsFor, activeChannel, active)
      : undefined;
  const shownKey = shown && JSON.stringify(shown);
  const reportedShown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (shownKey === reportedShown.current) {
      return;
    }
    reportedShown.current = shownKey;
    if (shown) {
      props.onShow?.(shown);
    }
  }, [shownKey]);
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
      const chatTarget = () => {
        if (creating) {
          return ".stelis-chat-create input";
        }
        if (editing) {
          return ".stelis-chat-side input";
        }
        if (activeBot !== undefined || activeChannelId !== undefined) {
          return "textarea";
        }
        return panel.current?.querySelector(".stelis-chat-bot-row")
          ? ".stelis-chat-bot-row"
          : ".stelis-chat-create-menu";
      };
      const target =
        panel.current?.querySelector<HTMLElement>(
          screen === "chat"
            ? chatTarget()
            : {
                settings: ".stelis-chat-settings-section[aria-current]",
                workflows: ".stelis-chat-workflows-screen .stelis-chat-bot-row",
              }[screen],
        ) ?? panel.current?.querySelector<HTMLElement>("button");
      target?.focus();
    }
  }, [open, activeBot, activeChannelId, creating, editing, screen, workspace]);

  const title = panelTitle(
    screen,
    screens,
    labels,
    active?.title ?? active?.bot ?? activeChannel?.name,
  );
  const bar = props.launcher === "bar";
  const navigation = props.navigation !== false;
  const panelClass = navigation
    ? "stelis-chat-panel"
    : "stelis-chat-panel stelis-chat-without-navigation";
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

  let workspaceContent: ReactNode = null;
  if (newChannel) {
    workspaceContent = (
      <ChatCreateChannel
        bots={bots}
        labels={labels}
        onCancel={() => backFromForm()}
        onClose={() => setOpen(false)}
        onCreated={showChannel}
      />
    );
  } else if (newBot) {
    workspaceContent = (
      <ChatCreateBot
        key="create"
        templates={serverBots.templates}
        labels={labels}
        onCancel={() => backFromForm()}
        onClose={() => setOpen(false)}
        onSaved={(instance) => {
          serverBots.saved(instance);
          leaveForm(instance.id);
        }}
      />
    );
  } else if (active === undefined && activeChannel === undefined) {
    workspaceContent = (
      <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-empty">
        <ChatCloseButton label={labels.close} onClick={() => setOpen(false)} />
      </header>
    );
  }

  const screenViews = (
    <>
      {navigation ? (
        <ChatNavigation
          screens={screens}
          screen={screen}
          attention={attention}
          waiting={waiting}
          labels={labels}
          onSelect={(key) => ShowChat(lastViewOn(key, view))}
        />
      ) : null}
      <div className="stelis-chat-screen" hidden={screen !== "chat"}>
        <ChatBotsSidebar
          labels={labels}
          canCreate={listsServerBots && serverBots.templates.length > 0}
          failed={listsServerBots && serverBots.error}
          loading={listsServerBots && serverBots.loading}
          empty={bots.length === 0}
          hasChannels={privateChannels.length > 0}
          canCreateChannel={listsServerBots}
          channelList={setChannelRows}
          publicChannels={{
            count: publicChannels.length,
            open: publicOpen,
            unread: publicChannels.reduce(
              (total, { channelId }) =>
                total + (unreadByKey[`channel:${channelId}`] ?? 0),
              0,
            ),
            list: setPublicRows,
            onToggle: () => togglePublic(!publicOpen),
          }}
          directList={setDirectRows}
          onCreate={() => ShowChat({ screen: "chat", newBot: true })}
          onCreateChannel={() => ShowChat({ screen: "chat", newChannel: true })}
          onRetry={serverBots.retry}
        />
        <div className="stelis-chat-split">
          <div ref={setWorkspace} className="stelis-chat-workspace">
            {workspaceContent}
          </div>
          {settingsFor === undefined ? null : (
            <aside className="stelis-chat-side" aria-label={labels.editBot}>
              <header className="stelis-chat-side-header">
                <SettingsIcon aria-hidden="true" />
                <strong>{labels.editBot}</strong>
                <Button
                  variant="ghost"
                  type="button"
                  className="stelis-chat-side-close"
                  title={labels.closeSettings}
                  aria-label={labels.closeSettings}
                  onClick={() => backFromForm(settingsFor)}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </header>
              {editing ? (
                <ChatCreateBot
                  key={editing.id}
                  instance={editing}
                  templates={serverBots.templates}
                  labels={labels}
                  onCancel={() => backFromForm(editing.id)}
                  onClose={() => setOpen(false)}
                  onSaved={serverBots.saved}
                />
              ) : null}
            </aside>
          )}
        </div>
      </div>
      {screen === "workflows" ? (
        <ChatWorkflowsScreen
          workflows={workflows}
          runs={workflowRuns}
          notices={stageNotices(bots)}
          catchingUp={workflowsCatchingUp}
          shown={view.workflows}
          labels={labels}
          onShow={(shown) => ShowChat({ screen: "workflows", ...shown })}
          onClose={() => setOpen(false)}
        />
      ) : null}
      {screen === "settings" ? (
        <ChatSettings
          sections={sections}
          section={section}
          plugin={plugin}
          pluginList={pluginList}
          labels={labels}
          onSection={(key) => ShowChat({ screen: "settings", section: key })}
          onPlugin={(name) =>
            ShowChat({
              screen: "settings",
              section: "plugins",
              plugin: name,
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
      renderEntry={props.renderEntry}
      labels={{ ...props.labels, ...bot.labels }}
      visible={open && screen === "chat" && active?.bot === bot.bot}
      selected={!creating && current?.bot === bot.bot}
      workspace={workspace}
      rows={directRows}
      onSelect={() => showBot(bot.bot)}
      onShowRun={showRun}
      onOpenThread={showChannel}
      onEdit={editBot(bot.bot)}
      settingsOpen={settingsFor === bot.bot && currentChannel === undefined}
      onClose={() => setOpen(false)}
      onUnreadChange={reportUnread}
    />
  ));
  const members = (subscribed: readonly string[], channel?: string) =>
    subscribed.map((id) => {
      const bot = bots.find((each) => each.bot === id);
      return {
        bot: id,
        title: bot?.title ?? id,
        avatar: bot?.avatar,
        onEdit: editBot(id, channel),
        settingsOpen: settingsFor === id,
      };
    });
  const channelChats = [...privateChannels, ...publicChannels].map(
    ({ bots: subscribed, public: isPublic, ...channel }, index) => (
      <ChannelChat
        key={channel.channelId}
        {...channel}
        publicChannel={isPublic === true}
        rowOrder={index}
        members={members(subscribed, channel.channelId)}
        labels={labels}
        sendError={props.sendError}
        renderEntry={props.renderEntry}
        visible={
          open && screen === "chat" && activeChannelId === channel.channelId
        }
        selected={!creating && currentChannel?.channelId === channel.channelId}
        workspace={workspace}
        rows={isPublic ? shownPublicRows : channelRows}
        onSelect={() => showChannel(channel.channelId)}
        onShowRun={showRun}
        onOpenThread={showChannel}
        onClose={() => setOpen(false)}
        onUnreadChange={reportUnread}
      />
    ),
  );
  if (page) {
    return (
      <TooltipProvider>
        <main
          ref={panel}
          className={`${panelClass} stelis-chat-page`}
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
          className={panelClass}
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
        ) : null}
        {dock ? (
          <ChatDock
            windows={view.windows}
            channels={[...channels, ...directs]}
            profiles={profiles}
            unanswered={unanswered.map(({ channel }) => channel)}
            labels={labels}
            renderEntry={props.renderEntry}
            onShowRun={showRun}
            onOpen={({ channel }) => OpenChatWindow({ channel })}
            onMinimize={({ channel }) => MinimizeChatWindow({ channel })}
            onClose={({ channel }) => CloseChatWindow({ channel })}
            onExpand={(place) => {
              if (place === undefined) {
                ShowChat({ screen: "chat" });
                return;
              }
              const direct = directs.find(
                ({ channelId }) => channelId === place.channel,
              );
              ShowChat(
                direct === undefined
                  ? { screen: "chat", channel: place.channel }
                  : { screen: "chat", bot: direct.bots[0] },
              );
            }}
          />
        ) : null}
        {bar || dock || props.launcher === "none" ? null : trigger}
        {channelChats}
        {botChats}
      </Dialog>
    </TooltipProvider>
  );
}

function chatShown(
  { screen, chat }: ChatState,
  settingsFor: string | undefined,
  channel: ChatChannelView | undefined,
  bot: ChatBot | undefined,
): ChatShown {
  if (screen !== "chat") {
    return { screen };
  }
  if (chat.newBot) {
    return { screen, form: "new-bot" };
  }
  if (chat.newChannel) {
    return { screen, form: "new-channel" };
  }
  if (settingsFor !== undefined) {
    return { screen, settings: settingsFor };
  }
  if (channel !== undefined) {
    return { screen, channelId: channel.channelId };
  }
  if (bot === undefined) {
    return { screen };
  }
  return bot.channelId === undefined
    ? { screen, bot: bot.bot }
    : { screen, bot: bot.bot, channelId: bot.channelId };
}

function lastViewOn(screen: ChatScreen, view: ChatState): ChatView {
  if (screen === "chat") {
    return { screen, ...view.chat };
  }
  if (screen === "workflows") {
    return { screen, ...view.workflows };
  }
  return { screen, ...view.settings };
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
    if (typeof channel === "string") {
      return { channel };
    }
    return typeof bot === "string" ? { bot } : {};
  } catch {
    return {};
  }
}

function useSavedSelection({
  bot,
  channel,
  newBot,
  newChannel,
}: ChatState["chat"]): Selection {
  useEffect(() => {
    if (channel !== undefined) {
      localStorage.setItem(SELECTION_KEY, JSON.stringify({ channel }));
    } else if (bot !== undefined) {
      localStorage.setItem(SELECTION_KEY, JSON.stringify({ bot }));
    }
  }, [bot, channel]);
  if (newBot || newChannel) {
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

export function UnreadBadge({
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
    <Badge
      className={cn(
        "st:h-5 st:min-w-5 st:bg-(--stelis-chat-unread) st:px-1 st:text-white st:tabular-nums",
        className,
      )}
      aria-label={label}
    >
      {unread > 99 ? "99+" : unread}
    </Badge>
  );
}

function ChatNavigation({
  screens,
  screen,
  attention,
  waiting,
  labels,
  onSelect,
}: {
  screens: [ChatScreen, string, LucideIcon][];
  screen: ChatScreen;
  attention: number;
  waiting: number;
  labels: ChatLabels;
  onSelect(screen: ChatScreen): void;
}) {
  return (
    <nav className="stelis-chat-navigation" aria-label={labels.navigation}>
      {screens.map(([key, label, Icon]) => {
        const [badge, reason] = {
          chat: [0, ""] as const,
          settings: [attention, labels.pluginsNeedingSettings] as const,
          workflows: [waiting, labels.needsYou] as const,
        }[key];
        return (
          <Tooltip key={key}>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  type="button"
                  aria-label={
                    badge > 0 ? `${label}, ${badge} ${reason}` : label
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

let publicChannelsOpen = false;

function usePublicChannelsOpen() {
  const [open, setOpen] = useState(publicChannelsOpen);
  const toggle = (value: boolean) => {
    publicChannelsOpen = value;
    setOpen(value);
  };
  return [open, toggle] as const;
}

function ChatBotsSidebar({
  labels,
  canCreate,
  failed,
  loading,
  empty,
  hasChannels,
  canCreateChannel,
  channelList,
  publicChannels,
  directList,
  onCreate,
  onCreateChannel,
  onRetry,
}: {
  labels: ChatLabels;
  canCreate: boolean;
  failed: boolean;
  loading: boolean;
  empty: boolean;
  hasChannels: boolean;
  canCreateChannel: boolean;
  channelList(element: HTMLDivElement | null): void;
  publicChannels: {
    count: number;
    open: boolean;
    unread: number;
    list(element: HTMLDivElement | null): void;
    onToggle(): void;
  };
  directList(element: HTMLDivElement | null): void;
  onCreate(): void;
  onCreateChannel(): void;
  onRetry(): void;
}) {
  return (
    <aside
      className="stelis-chat-sidebar stelis-chat-rail"
      aria-label={labels.chat}
    >
      <ChatResizeHandle label={labels.resizeBots} />
      <header className="stelis-chat-header stelis-chat-list-header">
        <strong>{labels.chat}</strong>
        {canCreate || canCreateChannel ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  type="button"
                  className="stelis-chat-create-menu"
                  aria-label={labels.create}
                  title={labels.create}
                />
              }
            >
              <PlusIcon strokeWidth={1.7} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label={labels.create}>
              {canCreate ? (
                <DropdownMenuItem onClick={onCreate}>
                  <BotIcon aria-hidden="true" />
                  {labels.newBot}
                </DropdownMenuItem>
              ) : null}
              {canCreateChannel ? (
                <DropdownMenuItem onClick={onCreateChannel}>
                  <HashIcon aria-hidden="true" />
                  {labels.newChannel}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>
      <div className="stelis-chat-sections">
        {hasChannels ? (
          <section className="stelis-chat-section" aria-label={labels.channels}>
            <div ref={channelList} className="stelis-chat-bots" />
          </section>
        ) : null}
        <section
          className="stelis-chat-section"
          aria-label={labels.directMessages}
        >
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
        {publicChannels.count > 0 ? (
          <section
            className="stelis-chat-section stelis-chat-public"
            aria-label={labels.publicChannels}
          >
            <Button
              variant="ghost"
              type="button"
              className="stelis-chat-section-toggle"
              title={labels.publicChannels}
              aria-expanded={publicChannels.open}
              onClick={publicChannels.onToggle}
            >
              <ChevronRightIcon aria-hidden="true" />
              <span className="stelis-chat-section-title">
                {labels.publicChannels}
              </span>
              <span className="stelis-chat-section-count">
                {publicChannels.count}
              </span>
              {publicChannels.open ? null : (
                <UnreadBadge
                  className="stelis-chat-row-unread"
                  unread={publicChannels.unread}
                  label={`${publicChannels.unread} ${labels.unread}`}
                />
              )}
            </Button>
            {publicChannels.open ? (
              <div ref={publicChannels.list} className="stelis-chat-bots" />
            ) : null}
          </section>
        ) : null}
      </div>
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
        {section === "chat" ? (
          <ChatPreferences labels={labels} />
        ) : (
          <ChatPluginSettings
            list={pluginList}
            labels={labels}
            selected={plugin}
            onSelect={onPlugin}
          />
        )}
      </div>
    </div>
  );
}

interface BotChatProps extends ChatBot {
  renderEntry?: RenderChatEntry;
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onEdit?(): void;
  settingsOpen: boolean;
  onSelect(): void;
  onShowRun(workflow: string, run: string): void;
  onOpenThread(channelId: string): void;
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

export function useOpenedChat(projectedChannelId: string | undefined) {
  const [opened, setOpened] = useState<string>();
  if (opened !== undefined && projectedChannelId === opened) {
    setOpened(undefined);
  }
  return [opened ?? projectedChannelId, setOpened] as const;
}

export function useReadCount(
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
  settingsOpen,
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
          <Button
            variant="ghost"
            type="button"
            className="stelis-chat-settings-toggle"
            title={labels.editBot}
            aria-label={labels.editBot}
            aria-pressed={settingsOpen}
            onClick={onEdit}
          >
            <SettingsIcon aria-hidden="true" />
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
  settingsOpen?: boolean;
}

interface ChannelChatProps extends Omit<ChatChannelView, "bots" | "public"> {
  members: readonly ChannelMember[];
  publicChannel: boolean;
  rowOrder: number;
  labels: ChatLabels;
  sendError?: string;
  renderEntry?: RenderChatEntry;
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onSelect(): void;
  onShowRun(workflow: string, run: string): void;
  onOpenThread(channelId: string): void;
  onClose(): void;
  onUnreadChange(key: string, unread: number): void;
}

function ChannelChat({
  channelId,
  name,
  members,
  labels,
  publicChannel,
  ...conversation
}: ChannelChatProps) {
  return (
    <Conversation
      {...conversation}
      publicChannel={publicChannel}
      unreadKey={`channel:${channelId}`}
      channelId={channelId}
      authors={members}
      title={name}
      icon={<ChannelIcon />}
      rowIcon={
        <>
          <ChannelIcon />
          <span className="stelis-chat-channel-stack" aria-hidden="true">
            {members.slice(0, 3).map(({ bot, title, avatar }) => (
              <ChatAvatar key={bot} bot={bot} avatar={avatar} title={title} />
            ))}
            {members.length < 2 ? (
              <span className="stelis-chat-avatar stelis-chat-channel-hash">
                <HashIcon strokeWidth={2} />
              </span>
            ) : null}
          </span>
        </>
      }
      detail={
        members.length === 0
          ? undefined
          : members.map((member) => member.title).join(", ")
      }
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
          {members.map(({ bot, title, avatar, onEdit, settingsOpen }) =>
            onEdit ? (
              <Button
                key={bot}
                variant="ghost"
                type="button"
                className="stelis-chat-channel-bot"
                aria-label={`${title}, ${labels.editBot}`}
                aria-pressed={settingsOpen}
                title={`${title}, ${labels.editBot}`}
                onClick={onEdit}
              >
                <ChatAvatar bot={bot} avatar={avatar} title={title} />
              </Button>
            ) : (
              <span
                key={bot}
                className="stelis-chat-channel-bot"
                role="img"
                aria-label={title}
                title={title}
              >
                <ChatAvatar bot={bot} avatar={avatar} title={title} />
              </span>
            ),
          )}
        </div>
      }
    />
  );
}

function ChannelIcon() {
  return (
    <span className="stelis-chat-avatar stelis-chat-channel-icon">
      <HashIcon strokeWidth={1.7} aria-hidden="true" />
    </span>
  );
}

interface ConversationProps {
  unreadKey: string;
  bot?: string;
  channelId?: string;
  authors?: readonly ChannelMember[];
  entries: readonly ChatEntry[];
  catchingUp: boolean;
  thinking?: boolean;
  title: string;
  icon: ReactNode;
  rowIcon?: ReactNode;
  detail?: string;
  actions?: ReactNode;
  emptyMessage: string;
  placeholder: string;
  labels: ChatLabels;
  readStoragePrefix: string;
  openChat?(): Promise<string>;
  onWatch?(): void;
  terminalRunId?: string;
  subscriptions?: readonly Subscription[];
  publicChannel?: boolean;
  topic?: string;
  rowOrder?: number;
  draft?: string;
  onDraftChange?(draft: string): void;
  suggestions?: ChatBot["suggestions"];
  sendError?: string;
  renderEntry?: RenderChatEntry;
  visible: boolean;
  selected: boolean;
  workspace: HTMLDivElement | null;
  rows: HTMLDivElement | null;
  onSelect(): void;
  onShowRun(workflow: string, run: string): void;
  onOpenThread(channelId: string): void;
  onClose(): void;
  onUnreadChange(key: string, unread: number): void;
}

function Conversation({
  unreadKey,
  bot,
  channelId: projectedChannelId,
  authors,
  entries: projectedEntries,
  catchingUp,
  thinking: running = false,
  title,
  icon,
  rowIcon = icon,
  detail,
  actions,
  emptyMessage,
  placeholder,
  labels,
  readStoragePrefix,
  openChat: createChat,
  onWatch,
  terminalRunId,
  subscriptions,
  publicChannel,
  topic,
  rowOrder,
  draft: controlledDraft,
  onDraftChange,
  suggestions = [],
  sendError,
  renderEntry,
  visible,
  selected,
  workspace,
  rows,
  onSelect,
  onShowRun,
  onOpenThread,
  onClose,
  onUnreadChange,
}: ConversationProps) {
  const entries = shownEntries(projectedEntries, useShowSystemMessages());
  const client = useStelisClient();
  const [channelId, setOpened] = useOpenedChat(projectedChannelId);
  const [localDraft, setLocalDraft] = useState("");

  const status = useChatStatus(channelId, running);
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId,
    visible,
    entries,
    statuses: [status],
    labels,
  });
  const arrived = entries.filter(
    (entry) => entry.from === "bot" || entry.from === "system",
  ).length;
  const runningTool = entries.findLast(
    (entry) => entry.tool?.status === "running",
  );
  const lastMessage = entries.findLast(
    (entry) => entry.from !== "tool" && entry.from !== "step",
  );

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
        style={rowOrder === undefined ? undefined : { order: rowOrder }}
        title={title}
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        {rowIcon}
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
              (namedMentions(
                entryText(labels, lastMessage) ?? "",
                authors ?? [],
              ) ||
                emptyMessage)}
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
    directBot: bot,
    authors,
    catchingUp,
    labels,
    sendError,
    renderEntry,
    sessions,
    runs,
    watch,
    subscriptions,
    publicChannel,
    topic,
    onShowRun,
    onOpenThread,
  };
  return (
    <>
      {row}
      {createPortal(
        <>
          <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-floating">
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
            entries={entries}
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
          />
          {terminal}
        </>,
        workspace,
      )}
    </>
  );
}

export function shownEntries(
  entries: readonly ChatEntry[],
  showSystem: boolean,
): ChatEntry[] {
  return entries.filter((entry) =>
    entry.from === "bot"
      ? entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0
      : entry.from !== "system" ||
        showSystem ||
        entry.status !== undefined ||
        entry.notice !== undefined ||
        StageAttention.safeParse(entry.data).success,
  );
}

export function usePaneSupport({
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

export type RenderChatEntry = (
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
  /** Called with the channel of a thread opened from this conversation, when the person opens it. */
  onOpenThread?(channelId: string): void;
  labels?: Partial<ChatLabels>;
  ref?: Ref<ChatConversationHandle>;
}

/** One conversation of the bot's chat, filling the element it is mounted in. */
export function ChatConversation(props: ChatConversationProps) {
  return (
    <ChatShadow fill>
      <TooltipProvider>
        <EmbeddedConversation {...props} />
      </TooltipProvider>
    </ChatShadow>
  );
}

function EmbeddedConversation({
  bot,
  channelId: channel,
  offerNewSession,
  renderEntry,
  renderStatus,
  aside,
  footer,
  emptyMessage = "Message the bot to start a conversation.",
  onOpenThread,
  labels: overrides,
  ref,
}: ChatConversationProps) {
  const client = useStelisClient();
  const labels = { ...defaultLabels, ...overrides };
  const projected = useChatBot(bot, channel);
  const profiles = useBotProfiles();
  const [channelId, setOpened] = useOpenedChat(projected.channelId);
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => box.current?.querySelector("textarea")?.focus(),
  }));
  const entries = shownEntries(projected.entries, useShowSystemMessages());
  const status = useChatStatus(channelId, projected.thinking === true);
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
        directBot={channel === undefined ? bot : undefined}
        channelId={channelId}
        entries={entries}
        status={status}
        workingRunId={projected.terminalRunId ?? status.runningRunId}
        catchingUp={projected.catchingUp}
        title={bot}
        emptyMessage={emptyMessage}
        placeholder={labels.message}
        labels={labels}
        draft={draft}
        onDraftChange={setDraft}
        sessions={sessions}
        runs={runs}
        watch={watch}
        openChat={openChat}
        offerNewSession={offerNewSession}
        renderEntry={renderEntry}
        renderStatus={renderStatus}
        aside={aside}
        footer={footer}
        onOpenThread={onOpenThread}
        subscriptions={projected.subscriptions}
        authors={[...profiles.values()]}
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
  directBot?: string;
  authors?: readonly ChannelMember[];
  channelId?: string;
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
  offerNewSession?: boolean;
  renderEntry?: RenderChatEntry;
  renderStatus?: (work: ChatWork) => ReactNode;
  aside?: ReactNode;
  footer?: ReactNode;
  onShowRun?(workflow: string, run: string): void;
  onOpenThread?(channelId: string): void;
  subscriptions?: readonly Subscription[];
  publicChannel?: boolean;
  topic?: string;
  comments?: boolean;
}

export function ChatPane({
  bot,
  directBot,
  authors,
  channelId,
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
  offerNewSession,
  renderEntry,
  renderStatus,
  aside,
  footer,
  onShowRun,
  onOpenThread,
  subscriptions,
  publicChannel = false,
  topic,
  comments = false,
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
  const [replyingTo, setReplyingTo] = useState<ChatEntry>();
  const messages = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const profiles = useBotProfiles();
  const known = [
    ...(authors ?? []),
    ...[...profiles.values()].filter(
      (profile) => !authors?.some((author) => author.bot === profile.bot),
    ),
  ];
  const authorOf = (bot: string): NoteAuthor =>
    known.find((each) => each.bot === bot) ?? { bot, title: bot };
  const named = (text: string) => namedMentions(text, known);
  const members = (subscriptions ?? []).map(({ bot }) => authorOf(bot));
  const outside = known.filter(
    (each) => !members.some((member) => member.bot === each.bot),
  );
  const mentionable =
    directBot === undefined
      ? [...members, ...(publicChannel ? outside : [])]
      : [];
  const mentions = useMentions({
    draft,
    setDraft,
    textarea,
    bots: mentionable,
  });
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
    if (
      (draft.trim() === "" && files.length === 0) ||
      lock.current ||
      catchingUp
    ) {
      return;
    }
    const content = mentions.resolve(draft.trim());
    lock.current = true;
    setSending(true);
    try {
      const id = channelId ?? (await openChat!());
      const replyTo = replyingTo?.id;
      if (files.length > 0) {
        const query =
          replyTo === undefined
            ? ""
            : `?replyTo=${encodeURIComponent(replyTo)}`;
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
            ...(replyTo === undefined ? {} : { replyTo }),
          }),
        );
      }
      setDraft("");
      mentions.clear();
      setFiles([]);
      setReplyingTo(undefined);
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
      await sendForResult(client, StopChannel.create({ channelId }));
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
    if (mentions.keyDown(event)) {
      return;
    }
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
    const bots = unnotified(entry, subscriptions, publicChannel);
    if (bots === undefined) {
      return undefined;
    }
    if (bots.length === 0) {
      return (
        <p className="stelis-chat-unnotified" role="note">
          {labels.nobodyInChannel}
        </p>
      );
    }
    const [before, after] = labels.nobodyNotified.split("{bots}");
    return (
      <p className="stelis-chat-unnotified" role="note">
        {before}
        {bots.map((id, index) => (
          <Fragment key={id}>
            {separator(index, bots.length, labels.or)}
            <button
              type="button"
              className="stelis-chat-mention"
              onClick={() => mentions.mention(authorOf(id))}
            >
              @{authorOf(id).title}
            </button>
          </Fragment>
        ))}
        {after}
      </p>
    );
  };

  const directColor =
    directBot === undefined ? undefined : botColor(authorOf(directBot));
  const atWork = workingBot ?? bot;
  const workingAuthor =
    atWork === undefined ? undefined : authorOf(atWork).title;
  const noteLabels = { ...labels, session: labels.workSession };
  const replyTo = (entry: ChatEntry) => () => {
    setReplyingTo(entry);
    textarea.current?.focus();
  };
  const quoteOf = (entry: ChatEntry) => {
    const quoted =
      entry.replyTo === undefined
        ? undefined
        : entries.find(({ id }) => id === entry.replyTo);
    return quoted === undefined
      ? undefined
      : {
          text: named(firstLine(labels, quoted)),
          onOpen: () =>
            messages.current
              ?.querySelector(`[data-entry-id="${CSS.escape(quoted.id)}"]`)
              ?.scrollIntoView({ block: "center", behavior: "smooth" }),
        };
  };

  const systemText = (entry: ChatEntry): ReactNode => {
    const notice = StageAttention.safeParse(entry.data);
    if (!notice.success) {
      return entryText(labels, entry);
    }
    const { workflow, key } = notice.data;
    return (
      <>
        {entry.text.split("\n")[0]?.replace(/:$/, "")}
        {onShowRun === undefined ? null : (
          <>
            {" "}
            <button
              type="button"
              className="st:font-medium st:underline st:underline-offset-2"
              onClick={() => onShowRun(workflow, key)}
            >
              {labels.openWorkflowRun}
            </button>
          </>
        )}
      </>
    );
  };

  const sessionOf = (runId: string): BotNoteSession => ({
    live: live(runId),
    reopenable:
      sessions.get(runId)?.reopenable === true ||
      runs.get(runId)?.reopenable === true,
    onWatch: (trigger) => watch(runId, trigger),
    onReopen: (trigger) => void reopen(runId, trigger),
  });

  const note = (
    entry: ChatEntry,
    index: number,
    list: readonly ChatEntry[],
  ) => {
    if (answers.get(entry.id) === null) {
      return null;
    }
    if (answers.has(entry.id)) {
      return unheard(entry) === undefined ? (
        <slot key={entry.id} name={entry.id} />
      ) : (
        <div key={entry.id} className="stelis-chat-message user">
          <slot name={entry.id} />
          {unheard(entry)}
        </div>
      );
    }
    if (entry.thread !== undefined) {
      return (
        <ThreadNote
          key={entry.id}
          channelId={entry.thread}
          name={entry.text}
          forwards={entry.forwards}
          labels={labels}
          onOpen={onOpenThread}
        />
      );
    }
    if (entry.notice === "new-session") {
      return (
        <div
          key={entry.id}
          role="separator"
          aria-label={labels.newSessionDivider}
          className="stelis-chat-divider"
        >
          <span>{labels.newSessionDivider}</span>
        </div>
      );
    }
    const waiting = queued.has(entry.id) ? (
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
    ) : undefined;
    if (comments && (entry.from === "user" || entry.from === "bot")) {
      const author =
        entry.from === "bot"
          ? authorOf(entry.authorId ?? bot ?? "")
          : undefined;
      const before = noteBefore(list, index);
      return (
        <Comment
          key={entry.id}
          entryId={entry.id}
          author={author}
          name={author?.title ?? labels.commentAuthor}
          continued={
            before?.from === entry.from && before.authorId === entry.authorId
          }
          queued={waiting !== undefined}
          text={named(entryText(labels, entry) ?? "")}
          tools={entry.from === "bot" ? toolsBefore(list, index) : []}
          attachments={attachmentCards(entry)}
          quote={quoteOf(entry)}
          notice={
            waiting === undefined ? (
              unheard(entry)
            ) : (
              <div className="stelis-chat-queued">{waiting}</div>
            )
          }
          {...(entry.runId === undefined
            ? {}
            : { session: sessionOf(entry.runId) })}
          labels={noteLabels}
          onReply={waiting === undefined ? replyTo(entry) : undefined}
        />
      );
    }
    if (waiting !== undefined) {
      return (
        <div key={entry.id} className="stelis-chat-queued">
          <div className="stelis-chat-bubble user">
            {named(entryText(labels, entry) ?? "")}
            {attachmentCards(entry)}
          </div>
          {waiting}
        </div>
      );
    }
    if (entry.step !== undefined) {
      return <ChatStep key={entry.id} step={entry.step} labels={labels} />;
    }
    if (entry.from === "user") {
      return (
        <UserNote
          key={entry.id}
          entryId={entry.id}
          text={named(entryText(labels, entry) ?? "")}
          afterBot={noteBefore(list, index)?.from === "bot"}
          color={directColor}
          attachments={attachmentCards(entry)}
          quote={quoteOf(entry)}
          forwardedBy={
            entry.forwarded === undefined
              ? undefined
              : labels.forwardedBy.replace(
                  "{bot}",
                  () => authorOf(entry.forwarded!.by).title,
                )
          }
          notice={unheard(entry)}
          labels={noteLabels}
          onReply={replyTo(entry)}
        />
      );
    }
    if (entry.from === "bot") {
      return (
        <BotNote
          key={entry.id}
          entryId={entry.id}
          author={authorOf(entry.authorId ?? bot ?? "")}
          text={named(entryText(labels, entry) ?? "")}
          authorship={
            directBot === undefined
              ? {
                  named: !sameAuthor(entry, noteBefore(list, index)),
                  faced: !sameAuthor(entry, noteAfter(list, index)),
                }
              : "direct"
          }
          afterUser={noteBefore(list, index)?.from === "user"}
          tools={toolsBefore(list, index)}
          attachments={attachmentCards(entry)}
          {...(entry.runId === undefined
            ? {}
            : { session: sessionOf(entry.runId) })}
          labels={noteLabels}
          onReply={replyTo(entry)}
        />
      );
    }
    if (entry.from === "tool") {
      return null;
    }
    if (entry.from === "system") {
      return <SystemNote key={entry.id}>{systemText(entry)}</SystemNote>;
    }
    return (
      <div key={entry.id} className={`stelis-chat-text ${entry.from}`}>
        {entryText(labels, entry)}
      </div>
    );
  };

  const rows = (list: readonly ChatEntry[], from: number) =>
    list.map((entry, index) => note(entry, from + index, entries));

  const earlier = Math.max(sessionStart, 0);
  const session = (
    <>
      {rows(entries.slice(earlier), earlier)}
      {working !== undefined ? <slot name={STATUS_SLOT} /> : null}
      {working === undefined && thinking ? (
        <WorkNote
          author={workingAuthor}
          cli={workingCommand?.split(" ")[0]?.split("/").at(-1)}
          live={workingRunId !== undefined && live(workingRunId)}
          labels={noteLabels}
          {...(workingRunId === undefined
            ? {}
            : { onWatch: (trigger) => watch(workingRunId, trigger) })}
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
      {topic === undefined ? null : (
        <TopicNote text={topic} labels={noteLabels} />
      )}
      {entries.length === 0 ? (
        <p className="stelis-chat-empty">
          {drawsEmpty ? <slot name={EMPTY_SLOT} /> : emptyMessage}
        </p>
      ) : null}
      {rows(entries.slice(0, earlier), 0)}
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
        {replyingTo === undefined ? null : (
          <div className="stelis-chat-replying">
            <ReplyIcon className="st:size-4 st:shrink-0" aria-hidden="true" />
            <span>
              <strong>
                {labels.replyingTo.replace("{author}", () =>
                  replyingTo.from === "user"
                    ? labels.you
                    : authorOf(replyingTo.authorId ?? bot ?? "").title,
                )}
              </strong>{" "}
              {named(firstLine(labels, replyingTo))}
            </span>
            <Button
              variant="ghost"
              type="button"
              aria-label={labels.cancelReply}
              title={labels.cancelReply}
              onClick={() => setReplyingTo(undefined)}
            >
              <XIcon className="st:size-4" aria-hidden="true" />
            </Button>
          </div>
        )}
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
        <MentionList label={labels.mentionBots} {...mentions.list} />
        <Textarea
          ref={textarea}
          rows={1}
          aria-label={placeholder}
          placeholder={placeholder}
          disabled={sending}
          value={draft}
          {...mentions.textarea}
          onChange={(event) =>
            mentions.change(
              event.target.value,
              event.target.selectionStart ?? event.target.value.length,
            )
          }
          onKeyDown={onKeyDown}
        />
        <Button
          type="submit"
          size="icon"
          aria-label={labels.send}
          title={labels.send}
          disabled={
            sending || catchingUp || (draft.trim() === "" && files.length === 0)
          }
        >
          <ArrowUpIcon className="st:size-5" aria-hidden="true" />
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

const sameAuthor = (entry: ChatEntry, other?: ChatEntry) =>
  other?.from === "bot" && other.authorId === entry.authorId;

function unnotified(
  entry: ChatEntry,
  subscriptions: readonly Subscription[] | undefined,
  publicChannel: boolean,
): string[] | undefined {
  if (
    entry.from !== "user" ||
    entry.mentions !== undefined ||
    subscriptions === undefined ||
    (subscriptions.length === 0 && !publicChannel) ||
    subscriptions.some(({ notify }) => notify === "all")
  ) {
    return undefined;
  }
  return subscriptions.map(({ bot }) => bot);
}

function separator(index: number, count: number, or: string): string {
  if (index === 0) {
    return "";
  }
  return index === count - 1 ? ` ${or} ` : ", ";
}

function firstLine(labels: ChatLabels, entry: ChatEntry): string {
  const text = entryText(labels, entry)?.trim() ?? "";
  return text === ""
    ? (entry.attachments?.map(({ filename }) => filename).join(", ") ?? "")
    : text.split("\n", 1)[0]!;
}

function entryText(labels: ChatLabels, entry?: ChatEntry) {
  if (entry?.status === "failed") {
    return labels.failed;
  }
  return entry?.notice === "new-session"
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

export function ChatAvatar({
  bot,
  avatar,
  title,
}: {
  bot?: string;
  avatar?: string | ChatSquishmoji;
  title: string;
}) {
  let face: ReactNode = initials(title);
  if (typeof avatar === "string") {
    face = <img src={avatar} alt="" />;
  } else if (avatar) {
    face = (
      <Squishmoji
        {...avatar}
        size="100%"
        className="stelis-chat-squishmoji"
        animOnHover
      />
    );
  }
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
      {face}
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

function stageNotices(
  bots: readonly Pick<ChatBot, "bot" | "entries">[],
): StageNotices {
  const notices = new Map<string, { bot: string; text: string }>();
  for (const { bot, entries } of bots) {
    for (const { data, text } of entries) {
      const notice = StageAttention.safeParse(data);
      if (notice.success) {
        notices.set(notice.data.stepId, { bot, text });
      }
    }
  }
  return notices;
}

export function workflowNotice(
  entries: readonly ChatEntry[],
): string | undefined {
  const top = entries.filter(
    ({ from, text }) =>
      from === "user" || from === "system" || (from === "bot" && text.trim()),
  );
  const last = top.at(-1);
  const asked = top.findLast(({ from }) => from !== "bot");
  return last?.from === "bot" &&
    asked?.from === "system" &&
    StageAttention.safeParse(asked.data).success
    ? last.id
    : undefined;
}
