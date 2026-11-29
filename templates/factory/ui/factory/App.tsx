import { cn } from "cn";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./components/ui/button.tsx";
import { IssueList } from "./IssueList.tsx";
import { IssueView } from "./IssueView.tsx";
import { NavRail } from "./NavRail.tsx";
import { ProjectManagerChat } from "./ProjectManagerChat.tsx";
import { ResizablePanel, type PanelLimits } from "./ResizablePanel.tsx";
import { pathOf } from "./route.ts";
import { useCommands, useStore } from "./store.ts";
import "./factory.css";

const ISSUES: PanelLimits = { min: 200, max: 480, initial: 288 };

function useLocationSync() {
  const selected = useStore((state) => state.selected);
  const stepId = useStore((state) => state.stepId);
  const session = useStore((state) => state.session);
  const draft = useStore((state) => state.draft);
  const { FollowPath } = useCommands();
  const first = useRef(true);
  useEffect(() => {
    const path = pathOf({ selected, stepId, session, draft });
    if (path !== location.pathname) {
      if (first.current) {
        history.replaceState(null, "", path);
      } else {
        history.pushState(null, "", path);
      }
    }
    first.current = false;
  }, [selected, stepId, session, draft]);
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
    <div className="fixed right-4 bottom-4 z-50 flex w-96 flex-col gap-2">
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

function NoIssue() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
      <p className="font-medium">No issue opened</p>
      <p className="text-muted-foreground">
        Pick an issue from the list, or add one with New issue.
      </p>
    </div>
  );
}

function Opened() {
  const selected = useStore((state) => state.selected);
  const draft = useStore((state) => state.draft);
  if (selected !== undefined) {
    return <IssueView key={selected} issueNum={selected} />;
  }
  return draft ? <ProjectManagerChat /> : <NoIssue />;
}

export function App() {
  const { LoadScenarios } = useCommands();
  useEffect(() => {
    LoadScenarios();
  }, [LoadScenarios]);
  useLocationSync();
  const [sidebarShown, setSidebarShown] = useState(true);
  return (
    <div className="flex h-dvh overflow-hidden py-2 pr-2">
      <NavRail
        sidebarShown={sidebarShown}
        onToggleSidebar={() => setSidebarShown(!sidebarShown)}
      />
      <ResizablePanel
        label="Issues"
        storageKey="factory.issues.width"
        limits={ISSUES}
        hidden={!sidebarShown}
        className="rounded-l-xl bg-card"
        handleClassName="bg-border"
      >
        <IssueList />
      </ResizablePanel>
      <main
        className={cn(
          "min-w-90 flex-1 overflow-hidden bg-card",
          sidebarShown ? "rounded-r-xl" : "rounded-xl",
        )}
      >
        <Opened />
      </main>
      <Notices />
    </div>
  );
}
