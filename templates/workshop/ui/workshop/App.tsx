import { useEffect } from "react";
import { Alert, AlertAction, AlertTitle } from "./components/ui/alert.tsx";
import { Button } from "./components/ui/button.tsx";
import { Home } from "./Home.tsx";
import { IssueView } from "./IssueView.tsx";
import { useCommands, useStore } from "./store.ts";
import "./workshop.css";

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
  const { DismissError, CloseIssueView, LoadRepository } = useCommands();
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, merged]);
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
      {selected === undefined ? <Home /> : <IssueView issueNum={selected} />}
    </div>
  );
}
