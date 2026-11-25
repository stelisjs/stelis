import { cn } from "cn";
import { XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Chat } from "stelisjs/react";
import { ChatSidebar, useChatSidebar } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import { IssueList } from "./IssueList.tsx";
import { IssueView } from "./IssueView.tsx";
import { ResizablePanel, type PanelLimits } from "./ResizablePanel.tsx";
import { pathOf } from "./route.ts";
import { useCommands, useStore } from "./store.ts";
import "./factory.css";

const ISSUES: PanelLimits = { min: 200, max: 480, initial: 288 };
const CHAT: PanelLimits = { min: 280, max: 640, initial: 320 };

function useLocationSync() {
  const selected = useStore((state) => state.selected);
  const text = useStore((state) => state.text);
  const stepId = useStore((state) => state.stepId);
  const session = useStore((state) => state.session);
  const { FollowPath } = useCommands();
  const first = useRef(true);
  useEffect(() => {
    const path = pathOf({ selected, text, stepId, session });
    if (path !== location.pathname) {
      if (first.current) {
        history.replaceState(null, "", path);
      } else {
        history.pushState(null, "", path);
      }
    }
    first.current = false;
  }, [selected, text, stepId, session]);
  useEffect(() => {
    const follow = () => FollowPath({ path: location.pathname });
    addEventListener("popstate", follow);
    return () => removeEventListener("popstate", follow);
  }, [FollowPath]);
}

function Notices() {
  const notices = useStore((state) => state.notices);
  const { DismissNotice } = useCommands();
  return (
    <div className="fixed right-4 bottom-12 z-50 flex w-96 flex-col gap-2">
      {notices.map(({ id, type, message }) => (
        <div
          key={id}
          role={type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 rounded-lg border bg-card p-3 shadow-md",
            type === "error" && "border-destructive/40 text-destructive",
          )}
        >
          <p className="min-w-0 flex-1 whitespace-pre-wrap">{message}</p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            onClick={() => DismissNotice({ id })}
          >
            <XIcon />
          </Button>
        </div>
      ))}
    </div>
  );
}

export function App() {
  const selected = useStore((state) => state.selected);
  const sidebar = useChatSidebar();
  const { LoadScenarios } = useCommands();
  useEffect(() => {
    LoadScenarios();
  }, [LoadScenarios]);
  useLocationSync();
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1">
        <ResizablePanel
          label="Issues"
          storageKey="factory.issues.width"
          limits={ISSUES}
          handle="end"
          fill={selected === undefined}
        >
          <IssueList onNewIssue={sidebar.newIssue} />
        </ResizablePanel>
        {selected !== undefined && (
          <main className="min-w-90 flex-1 overflow-hidden bg-card">
            <IssueView key={selected} issueNum={selected} />
          </main>
        )}
        <ResizablePanel
          label="Stelis chat"
          storageKey="factory.chat.width"
          limits={CHAT}
          handle="start"
        >
          <ChatSidebar view={sidebar} />
        </ResizablePanel>
      </div>
      <Chat dynamicBots launcher="bar" />
      <Notices />
    </div>
  );
}
