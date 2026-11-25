import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { ChatConversation, type ChatConversationHandle } from "stelisjs/react";
import { useCommands, useStore } from "./store.ts";

const BOT = "stelis";

export function useChatSidebar() {
  const selected = useStore((state) => state.selected);
  const thread = useStore((state) => state.thread);
  const issue = useStore((state) =>
    selected === undefined ? undefined : state.issues[selected],
  );
  const { OpenThread } = useCommands();
  const composer = useRef<ChatConversationHandle>(null);
  const [choice, setChoice] = useState({ selected, thread, root: false });
  const current =
    choice.selected === selected && choice.thread === thread
      ? choice
      : { selected, thread, root: false };
  if (current !== choice) {
    setChoice(current);
  }
  const [focusRequests, setFocusRequests] = useState(0);
  useEffect(() => {
    if (focusRequests > 0) {
      composer.current?.focus();
    }
  }, [focusRequests]);
  const open =
    thread !== undefined
      ? { threadId: thread, label: "Thread" }
      : issue?.thread !== undefined
        ? {
            threadId: issue.thread.threadId,
            label: `#${issue.issueNum} thread`,
          }
        : undefined;
  return {
    composer,
    open,
    root: open === undefined || current.root,
    showRoot: () => setChoice({ ...current, root: true }),
    showThread: () => setChoice({ ...current, root: false }),
    openThread: (messageId: string) => {
      setChoice({ ...current, root: false });
      OpenThread({ messageId });
    },
    newIssue: () => {
      setChoice({ ...current, root: true });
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

export function ChatSidebar({ view }: { view: ChatSidebarView }) {
  const { composer, open, root } = view;
  return (
    <aside
      aria-label="Stelis chat"
      className="flex h-full w-80 shrink-0 flex-col overflow-hidden rounded-xl border bg-card"
    >
      <header className="flex min-h-11 items-center gap-2 border-b py-2 pr-2 pl-4">
        <h1 className="flex-1 font-semibold">Stelis</h1>
        {open !== undefined && (
          <div
            role="group"
            aria-label="Conversation"
            className="flex rounded-lg bg-muted p-0.5 text-xs"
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
        )}
      </header>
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
          <ChatConversation
            bot={BOT}
            threadId={open.threadId}
            emptyMessage="Ask about this issue or tell Stelis what to change."
          />
        )}
      </div>
    </aside>
  );
}
