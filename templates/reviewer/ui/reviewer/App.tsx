import { useEffect, useMemo } from "react";
import { ChatPanel } from "./chat/ChatPanel.tsx";
import { MainPane } from "./main/MainPane.tsx";
import { useTheme } from "./shared/theme.ts";
import { Sidebar } from "./sidebar/Sidebar.tsx";
import { commandsFor } from "./store/commands.ts";
import { initialPrefs, initialState, type Prefs, type State } from "./store/reducer.ts";
import { ReviewerProvider, useSend, useStore } from "./store/store.ts";
import { TopBar } from "./topbar/TopBar.tsx";
import "./review.css";

const readHash = () => /^#\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1];

const ALLOWED: { [K in keyof Prefs]: readonly Prefs[K][] } = {
  diffStyle: ["split", "unified"],
  unmodified: ["show", "hide"],
  theme: ["system", "light", "dark"],
};

function storedPrefs(): Prefs {
  const stored = <K extends keyof Prefs>(key: K): Prefs[K] => {
    const value = localStorage.getItem(`reviewer.${key}`);
    return ALLOWED[key].find((allowed) => allowed === value) ?? initialPrefs[key];
  };
  return {
    diffStyle: stored("diffStyle"),
    unmodified: stored("unmodified"),
    theme: stored("theme"),
  };
}

const init = (): State => ({
  ...initialState,
  app: { ...initialState.app, reviewId: readHash() },
  topbar: { ...initialState.topbar, prefs: storedPrefs() },
});

export function App() {
  const { state, dispatch, catchingUp } = useStore(init);
  const send = useSend();
  const run = useMemo(() => commandsFor(send, dispatch), [send, dispatch]);
  const { prefs } = state.topbar;
  const theme = useTheme(prefs.theme);
  const { reviewId, notice } = state.app;
  const snapshot = reviewId ? state.reviews.reviews[reviewId]?.snapshot : undefined;

  useEffect(() => {
    for (const [key, value] of Object.entries(prefs))
      localStorage.setItem(`reviewer.${key}`, value);
  }, [prefs]);
  useEffect(() => {
    if (reviewId && readHash() !== reviewId) window.location.hash = `/${reviewId}`;
  }, [reviewId]);
  useEffect(() => {
    const read = () => dispatch({ type: "reviewSelected", reviewId: readHash() });
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [dispatch]);
  useEffect(() => {
    if (reviewId && snapshot) void run.loadPatches(reviewId, snapshot);
  }, [run, reviewId, snapshot]);

  if (catchingUp)
    return (
      <p className="loading" role="status">
        Loading reviews…
      </p>
    );
  return (
    <ReviewerProvider value={{ state, dispatch, run, theme, catchingUp }}>
      <div className="app">
        <TopBar />
        {notice && (
          <p className="notice" role="alert">
            {notice}
            <button className="link" onClick={() => dispatch({ type: "noticeDismissed" })}>
              Dismiss
            </button>
          </p>
        )}
        <div className="workspace">
          <Sidebar />
          <MainPane />
        </div>
        <ChatPanel />
      </div>
    </ReviewerProvider>
  );
}
