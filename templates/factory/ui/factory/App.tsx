import { cn } from "cn";
import { XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Chat } from "stelisjs/react";
import { ChatSidebar, useChatSidebar } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import { IssueList } from "./IssueList.tsx";
import { IssueView } from "./IssueView.tsx";
import { pathOf } from "./route.ts";
import { useCommands, useStore } from "./store.ts";
import "./factory.css";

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
      <div className="flex min-h-0 flex-1 gap-4 px-4 pt-4">
        <ChatSidebar view={sidebar} />
        <aside
          className={cn(
            "flex flex-col overflow-hidden rounded-xl border bg-card",
            selected === undefined ? "flex-1" : "w-72 shrink-0",
          )}
        >
          <IssueList onNewIssue={sidebar.newIssue} />
        </aside>
        {selected !== undefined && (
          <main className="min-w-0 flex-1 overflow-hidden rounded-xl border bg-card">
            <IssueView key={selected} issueNum={selected} />
          </main>
        )}
      </div>
      <Chat dynamicBots launcher="bar" />
      <Notices />
    </div>
  );
}
