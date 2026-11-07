import { useEffect, useRef } from "react";
import { Alert, AlertAction, AlertTitle } from "./components/ui/alert.tsx";
import { Button } from "./components/ui/button.tsx";
import { IssueView } from "./IssueView.tsx";
import { pathOf, routeOf } from "./route.ts";
import { useCommands, useStore } from "./store.ts";
import { Timeline } from "./Timeline.tsx";
import "./workshop.css";

function useLocationSync() {
  const selected = useStore((state) => state.selected);
  const step = useStore((state) => state.step);
  const sessionNum = useStore((state) => state.sessionNum);
  const stage = useStore((state) => state.stage);
  const { SelectIssue, CloseIssueView } = useCommands();
  const shown = useRef(selected);
  useEffect(() => {
    const path = pathOf({ selected, step, sessionNum, stage });
    if (path !== location.pathname) {
      const unpinned = shown.current === selected && step === undefined && sessionNum === undefined;
      if (unpinned) history.replaceState(null, "", path);
      else history.pushState(null, "", path);
    }
    shown.current = selected;
  }, [selected, step, sessionNum, stage]);
  useEffect(() => {
    const follow = () => {
      const { selected, ...route } = routeOf(location.pathname);
      if (selected === undefined) CloseIssueView();
      else SelectIssue({ issueNum: selected, ...route });
    };
    addEventListener("popstate", follow);
    return () => removeEventListener("popstate", follow);
  }, [SelectIssue, CloseIssueView]);
}

export function App() {
  const repository = useStore((state) => state.repository);
  const selected = useStore((state) => state.selected);
  const error = useStore((state) => state.error);
  const merged = useStore((state) =>
    Object.values(state.issues)
      .map((issue) => issue.merge?.sha)
      .filter(Boolean)
      .join(","),
  );
  const { DismissError, CloseIssueView, LoadRepository, NewIssue } = useCommands();
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, merged]);
  useLocationSync();
  return (
    <div>
      <header className="flex items-baseline gap-4 border-b bg-card px-6 py-3">
        <Button
          variant="ghost"
          className="h-auto px-0 text-base font-bold hover:bg-transparent"
          onClick={CloseIssueView}
        >
          Workshop
        </Button>
        {repository && (
          <span className="text-muted-foreground" title="Target repository">
            {repository.path} <code className="font-mono text-xs">{repository.mainBranch}</code>
          </span>
        )}
      </header>
      {error && (
        <Alert variant="destructive" className="mx-6 mt-3 w-auto">
          <AlertTitle>{error}</AlertTitle>
          <AlertAction>
            <Button variant="ghost" size="xs" onClick={DismissError}>
              Dismiss
            </Button>
          </AlertAction>
        </Alert>
      )}
      <div className="px-6 pt-4">
        <Button onClick={() => NewIssue({})}>New issue</Button>
      </div>
      <main className="flex items-start gap-6 px-6 pt-3 pb-4">
        <Timeline selected={selected} />
        {selected !== undefined && <IssueView issueNum={selected} />}
      </main>
    </div>
  );
}
