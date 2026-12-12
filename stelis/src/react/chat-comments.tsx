import { useState, type ReactNode } from "react";
import { CreateChannel } from "../core/system/commands/stelis-commands.js";
import {
  ChatPane,
  defaultLabels,
  shownEntries,
  usePaneSupport,
  type ChatLabels,
} from "./chat.js";
import { useBotProfiles, useChatChannel } from "./chat-bots.js";
import { useShowSystemMessages } from "./chat-preferences.js";
import { ChatShadow } from "./chat-shadow.js";
import { useChatStatus } from "./chat-status.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { TooltipProvider } from "./ui/tooltip.js";

export interface CommentsProps {
  /** An id the app chooses, such as `recipe-42`. The first comment opens the channel, as a public one, when it is not open yet. */
  channelId: string;
  /** The name of the channel the first comment opens. */
  name: string;
  /** What the comments are on, in plain text, which the first comment opens the channel with. Every bot that takes a turn in the channel is told. */
  topic?: string;
  /** A string is drawn in the chat's styles, any other node in the page's own. */
  emptyMessage?: ReactNode;
  labels?: Partial<ChatLabels>;
}

/** The messages of one channel as comments on the page, as tall as they are. */
export function Comments(props: CommentsProps) {
  return (
    <ChatShadow inline>
      <TooltipProvider>
        <ChannelComments {...props} />
      </TooltipProvider>
    </ChatShadow>
  );
}

function ChannelComments({
  channelId,
  name,
  topic,
  emptyMessage,
  labels: overrides,
}: CommentsProps) {
  const client = useStelisClient();
  const labels = { ...defaultLabels, ...overrides };
  const channel = useChatChannel(channelId);
  const profiles = useBotProfiles();
  const [draft, setDraft] = useState("");
  const entries = shownEntries(channel.entries, useShowSystemMessages());
  const opened = channel.open ? channelId : undefined;
  const status = useChatStatus(opened, channel.thinking === true);
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId: opened,
    visible: true,
    entries,
    statuses: [status],
    labels,
  });
  const open = async () => {
    await sendForResult(
      client,
      CreateChannel.create({
        channelId,
        name,
        bots: [],
        public: true,
        ...(topic === undefined ? {} : { topic }),
      }),
    );
    return channelId;
  };
  return (
    <div className="stelis-chat-embedded stelis-chat-comments">
      <ChatPane
        channelId={opened}
        entries={entries}
        status={status}
        workingRunId={channel.terminalRunId ?? status.runningRunId}
        catchingUp={channel.catchingUp}
        title={name}
        emptyMessage={emptyMessage ?? labels.noComments}
        placeholder={labels.comment}
        labels={labels}
        draft={draft}
        onDraftChange={setDraft}
        sessions={sessions}
        runs={runs}
        watch={watch}
        openChat={open}
        authors={[...profiles.values()]}
        subscriptions={channel.subscriptions}
        publicChannel={channel.public || !channel.open}
        comments
      />
      {terminal}
    </div>
  );
}
