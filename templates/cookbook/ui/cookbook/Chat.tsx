import { Chat as ChatUI, useStelisClient } from "stelisjs/react";
import { BOT, type Conversation } from "./chat.ts";
import { openBookChat } from "./chat-client.ts";
import type { Copy } from "./i18n.ts";
import "stelisjs/react/chat.css";

export function Chat({ conversation, copy, catchingUp, draft, onDraftChange, open, onOpenChange, recipeTitle = "" }: {
  conversation: Conversation; copy: Copy; catchingUp: boolean; recipeTitle?: string;
  draft: string; onDraftChange(draft: string): void;
  open: boolean; onOpenChange(open: boolean): void;
}) {
  const client = useStelisClient();
  return <ChatUI
    bot={BOT}
    title={copy.assistant}
    chatId={conversation.chatId}
    entries={conversation.entries.map(entry => ({ ...entry,
      text: entry.status ? `${copy[entry.status]}${entry.status === "toolFailed" && entry.text ? `\n${entry.text}` : ""}` : entry.text,
    }))}
    catchingUp={catchingUp}
    thinking={conversation.running.length > 0}
    emptyMessage={copy.assistantHelp}
    labels={{ bots: copy.bots, back: copy.backToBots, searchBots: copy.searchBots, noBots: copy.noBots, noMatches: copy.noMatchingBots,
      loading: copy.loading, thinking: copy.thinking, idle: copy.ready, newChat: copy.ready,
      close: copy.close, open: copy.assistant, unread: copy.unread, message: copy.message, send: copy.send }}
    sendError={copy.sendFailed}
    openChat={() => openBookChat(client.url)}
    allowNewChat={false}
    open={open}
    onOpenChange={onOpenChange}
    draft={draft}
    onDraftChange={onDraftChange}
    suggestions={recipeTitle ? [
      { label: copy.edit, content: `${copy.editPrompt} ${recipeTitle}\n` },
      { label: copy.check, content: `${copy.scanPrompt} ${recipeTitle}` },
    ] : []}
  />;
}
