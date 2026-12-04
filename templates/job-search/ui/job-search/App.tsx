import { XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Chat } from "stelisjs/react";
import { SEARCHES_CHANNEL } from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import { JobPage } from "./JobPage.tsx";
import { JobsPage } from "./JobTable.tsx";
import { NavRail } from "./NavRail.tsx";
import { pathOf } from "./route.ts";
import { SearchesPage } from "./SearchesPage.tsx";
import { SessionDialog, SessionWindow } from "./SessionWindow.tsx";
import { useCommands, useStore } from "./store.ts";
import { startOf } from "./view.ts";
import "./job-search.css";

function useLocationSync() {
  const page = useStore((state) => state.page);
  const jobNum = useStore((state) => state.jobNum);
  const searchNum = useStore((state) => state.searchNum);
  const tab = useStore((state) => state.tab);
  const file = useStore((state) => state.file);
  const runId = useStore((state) => state.runId);
  const { FollowPath } = useCommands();
  const first = useRef(true);
  useEffect(() => {
    const path = pathOf({ page, jobNum, searchNum, tab, file, runId });
    if (path !== location.pathname) {
      if (first.current) {
        history.replaceState(null, "", path);
      } else {
        history.pushState(null, "", path);
      }
    }
    first.current = false;
  }, [page, jobNum, searchNum, tab, file, runId]);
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
    <div className="fixed top-4 right-4 z-50 flex w-96 flex-col gap-2">
      {notices.map(({ id, message }) => (
        <div
          key={id}
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-card p-3 text-destructive shadow-md"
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

function Page() {
  const page = useStore((state) => state.page);
  const jobNum = useStore((state) => state.jobNum);
  if (page === "job" && jobNum !== undefined) {
    return <JobPage key={jobNum} jobNum={jobNum} />;
  }
  return page === "searches" ? <SearchesPage /> : <JobsPage />;
}

export function App() {
  const { OpenChat } = useCommands();
  const page = useStore((state) => state.page);
  const runId = useStore((state) => state.runId);
  const start = useStore(startOf);
  const landed = useRef(page);
  useEffect(() => {
    if (landed.current === "jobs") {
      OpenChat({ channel: SEARCHES_CHANNEL, minimized: true });
    }
  }, [OpenChat]);
  useLocationSync();
  if (page === "session" && runId !== undefined) {
    return <SessionWindow runId={runId} />;
  }
  return (
    <div className="flex h-dvh overflow-hidden py-2 pr-16">
      <NavRail />
      <main className="min-w-90 flex-1 overflow-hidden rounded-xl bg-card">
        <Page />
      </main>
      <Chat
        dynamicBots
        launcher="dock"
        {...(start === undefined ? {} : { start })}
      />
      <Notices />
      <SessionDialog />
    </div>
  );
}
