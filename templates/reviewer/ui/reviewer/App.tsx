import { useEffect } from "react";
import { ChatPanel } from "./chat/ChatPanel.tsx";
import { GuidesSidebar } from "./guides/GuidesSidebar.tsx";
import { MainPane } from "./main/MainPane.tsx";
import { useTheme } from "./shared/theme.ts";
import { Sidebar } from "./sidebar/Sidebar.tsx";
import { readHash } from "./store/location.ts";
import { currentReview } from "./store/selectors.ts";
import { useCatchingUp, useCommands, useStore } from "./store/store.ts";
import { TopBar } from "./topbar/TopBar.tsx";
import "./review.css";

export function App() {
  const catchingUp = useCatchingUp();
  const notice = useStore((state) => state.app.notice);
  const guides = useStore((state) => state.topbar.prefs.guides === "show");
  const review = useStore(currentReview);
  const { resolved } = useTheme();
  const { DismissNotice, ReadPatches, RestoreView, SelectReview } = useCommands();
  const reviewId = review?.reviewId;
  const snapshot = review?.snapshot;

  useEffect(() => {
    RestoreView();
    const read = () => SelectReview({ reviewId: readHash() });
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [RestoreView, SelectReview]);
  useEffect(() => {
    document.documentElement.dataset["theme"] = resolved;
  }, [resolved]);
  useEffect(() => {
    if (!reviewId || !snapshot) return;
    const { snapshotId, parts } = snapshot;
    ReadPatches({ reviewId, snapshotId, parts: parts.map(({ part }) => part) });
  }, [ReadPatches, reviewId, snapshot]);

  if (catchingUp)
    return (
      <p className="loading" role="status">
        Loading reviews…
      </p>
    );
  return (
    <div className="app">
      <TopBar />
      {notice && (
        <p className="notice" role="alert">
          {notice}
          <button className="link" onClick={DismissNotice}>
            Dismiss
          </button>
        </p>
      )}
      <div className="workspace">
        {guides && <GuidesSidebar />}
        <Sidebar />
        <MainPane />
      </div>
      <ChatPanel />
    </div>
  );
}
