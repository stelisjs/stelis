import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import {
  ChatConversation,
  type ChatConversationHandle,
  type ChatConversationProps,
} from "stelisjs/react";
import { issueOfThread } from "../../projections/status.ts";
import { useCommands, useStore } from "./store.ts";

const BOT = "stelis";

export function useChatSidebar() {
  const thread = useStore((state) => state.thread);
  const issueNum = useStore((state) =>
    thread === undefined
      ? undefined
      : issueOfThread(state.issues, thread)?.issueNum,
  );
  const { OpenThread } = useCommands();
  const composer = useRef<ChatConversationHandle>(null);
  const [left, setLeft] = useState<string>();
  const [focusRequests, setFocusRequests] = useState(0);
  useEffect(() => {
    if (focusRequests > 0) {
      composer.current?.focus();
    }
  }, [focusRequests]);
  const open =
    thread === undefined
      ? undefined
      : {
          threadId: thread,
          label: issueNum === undefined ? "Thread" : `#${issueNum} thread`,
        };
  return {
    composer,
    open,
    root: thread === undefined || left === thread,
    showRoot: () => setLeft(thread),
    showThread: () => setLeft(undefined),
    openThread: (messageId: string) => {
      setLeft(undefined);
      OpenThread({ messageId });
    },
    newIssue: () => {
      setLeft(thread);
      setFocusRequests((count) => count + 1);
    },
  };
}

export type ChatSidebarView = ReturnType<typeof useChatSidebar>;

function SwitchOption({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "rounded-md px-2 py-1",
        active
          ? "bg-card font-medium shadow-xs"
          : "text-muted-foreground hover:text-foreground",
      )}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export function ThreadChat({
  threadId,
  renderEntry,
  aside,
}: Pick<ChatConversationProps, "threadId" | "renderEntry" | "aside">) {
  return (
    <ChatConversation
      bot={BOT}
      threadId={threadId}
      renderEntry={renderEntry}
      aside={aside}
      emptyMessage="Ask about this issue or tell Stelis what to change."
    />
  );
}

export function ChatSidebar({ view }: { view: ChatSidebarView }) {
  const { composer, open, root } = view;
  return (
    <>
      {open !== undefined && (
        <header className="flex justify-end py-2 pr-2 pl-3">
          <div
            role="group"
            aria-label="Conversation"
            className="flex rounded-lg bg-foreground/5 p-0.5 text-xs"
          >
            <SwitchOption
              active={root}
              label="Factory chat"
              onClick={view.showRoot}
            />
            <SwitchOption
              active={!root}
              label={open.label}
              onClick={view.showThread}
            />
          </div>
        </header>
      )}
      <div className="min-h-0 flex-1">
        {root || open === undefined ? (
          <ChatConversation
            ref={composer}
            bot={BOT}
            onOpenThread={view.openThread}
            offerNewSession
            emptyMessage="Describe a change and Stelis writes the issues."
          />
        ) : (
          <ThreadChat threadId={open.threadId} />
        )}
      </div>
    </>
  );
}
