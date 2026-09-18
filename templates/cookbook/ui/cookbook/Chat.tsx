import { Chat as ChatUI, useStelisClient } from "stelisjs/react";
import { BOT, type Conversation } from "./chat.ts";
import { openBookChat } from "./chat-client.ts";
import { botConfig, templateBotConfig } from "../../bots/config.ts";
import { dictionaries, type Copy } from "./i18n.ts";
import "stelisjs/react/chat.css";

const chatLabels = (copy: Copy) => ({
  bots: copy.bots,
  newSessionPrompt: copy.newSessionPrompt,
  reopenedSessionPrompt: copy.reopenedSessionPrompt,
  advancedBotOptions: copy.advancedBotOptions,
  reopenWithinMs: copy.reopenWithinMs,
  reopenWithinMsHelp: copy.reopenWithinMsHelp,
  invalidWithinMs: copy.invalidWithinMs,

  botPromptHelp: copy.botPromptHelp,
  botReference: copy.botReference,
  stateVariables: copy.stateVariables,
  stateVariablesHelp: copy.stateVariablesHelp,
  pendingMessagesPreview: copy.pendingMessagesPreview,
  recentMessagesPreview: copy.recentMessagesPreview,
  historyPreview: copy.historyPreview,
  noStateVariables: copy.noStateVariables,
  commandPreview: copy.commandPreview,
  commandPreviewHelp: copy.commandPreviewHelp,
  commandPreviewFailed: copy.commandPreviewFailed,
  updatingCommands: copy.updatingCommands,
  newSessionCommand: copy.newSessionCommand,
  reopenedSessionCommand: copy.reopenedSessionCommand,
  noReopenCommand: copy.noReopenCommand,
  commandDirectory: copy.commandDirectory,
  botAvatar: copy.botAvatar,
  editBot: copy.editBot,
  editBotHelp: copy.editBotHelp,
  saveBot: copy.saveBot,
  savingBot: copy.savingBot,
  editBotFailed: copy.editBotFailed,
  botNameFixed: copy.botNameFixed,
  newBot: copy.newBot,
  createBot: copy.createBot,
  creatingBot: copy.creatingBot,
  cancelCreateBot: copy.cancelCreateBot,
  botName: copy.botName,
  botTemplate: copy.botTemplate,
  botSettings: copy.botSettings,
  createBotHelp: copy.createBotHelp,
  optionalBotSetting: copy.optionalBotSetting,
  botSettingJson: copy.botSettingJson,
  invalidConfigJson: copy.invalidConfigJson,
  checkBotSettings: copy.checkBotSettings,
  botNameRequired: copy.botNameRequired,
  createBotFailed: copy.createBotFailed,
  botTemplatesFailed: copy.botTemplatesFailed,
  retryBotTemplates: copy.retryBotTemplates,
  back: copy.backToBots,
  searchBots: copy.searchBots,
  noBots: copy.noBots,
  noMatches: copy.noMatchingBots,
  loading: copy.loading,
  thinking: copy.thinking,
  idle: copy.ready,
  close: copy.close,
  open: copy.bots,
  unread: copy.unread,
  message: copy.message,
  send: copy.send,
  closeTerminal: copy.close,
  terminal: copy.terminal,
  session: copy.session,
  botSession: copy.botSession,
  step: copy.step,
  running: copy.sessionRunning,
  exited: copy.sessionExited,
  sessionDetails: copy.sessionDetails,
  sessionRunning: copy.oneSessionRunning,
  sessionsRunning: copy.sessionsRunning,
  waiting: copy.sessionWaiting,
  sessionWaiting: copy.oneSessionWaiting,
  sessionsWaiting: copy.sessionsWaiting,
  awaitingReply: copy.awaitingReply,
  replyPrompt: copy.replyPrompt,
  queued: copy.queued,
  interrupt: copy.interrupt,
  sessionFinished: copy.oneSessionFinished,
  sessionsFinished: copy.sessionsFinished,
});

export function Chat({
  conversation,
  templateConversation,
  copy,
  catchingUp,
  draft,
  onDraftChange,
  open,
  onOpenChange,
  recipeTitle = "",
}: {
  conversation: Conversation;
  templateConversation: Conversation;
  copy: Copy;
  catchingUp: boolean;
  recipeTitle?: string;
  draft: string;
  onDraftChange(draft: string): void;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const client = useStelisClient();
  const entries = (conversation: Conversation, languageCopy = copy) =>
    conversation.entries.map((entry) => ({
      ...entry,
      text: entry.status
        ? `${languageCopy[entry.status]}${entry.status === "toolFailed" && entry.text ? `\n${entry.text}` : ""}`
        : entry.text,
    }));
  return (
    <ChatUI
      dynamicBots
      bots={[
        {
          bot: BOT,
          title: botConfig.name,
          avatar: botConfig.avatar,
          chatId: conversation.chatId,
          entries: entries(conversation),
          catchingUp,
          thinking: conversation.running.length > 0,
          emptyMessage: copy.assistantHelp,
          terminalTaskId: conversation.running.at(-1),
          sendError: copy.sendFailed,
          openChat: () => openBookChat(client.url),
          draft,
          onDraftChange,
          suggestions: recipeTitle
            ? [
                { label: copy.edit, content: `${copy.editPrompt} ${recipeTitle}\n` },
                { label: copy.check, content: `${copy.scanPrompt} ${recipeTitle}` },
              ]
            : [],
        },
        {
          bot: templateBotConfig.id,
          title: templateBotConfig.name,
          avatar: templateBotConfig.avatar,
          chatId: templateConversation.chatId,
          entries: entries(templateConversation, dictionaries.en),
          catchingUp,
          thinking: templateConversation.running.length > 0,
          emptyMessage: templateBotConfig.description,
          terminalTaskId: templateConversation.running.at(-1),
          labels: chatLabels(dictionaries.en),
          sendError: dictionaries.en.sendFailed,
          openChat: () => openBookChat(client.url, templateBotConfig.id),
        },
      ]}
      labels={chatLabels(copy)}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
