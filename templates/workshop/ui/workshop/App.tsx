import { Home } from "./Home.tsx";
import { TaskView } from "./TaskView.tsx";
import { useCommands, useStore } from "./store.ts";
import "./workshop.css";

export function App() {
  const repository = useStore((state) => state.repository);
  const selected = useStore((state) => state.selected);
  const error = useStore((state) => state.error);
  const { DismissError, CloseTaskView } = useCommands();
  return (
    <div className="workshop">
      <header className="masthead">
        <button className="brand" onClick={CloseTaskView}>
          Workshop
        </button>
        {repository && (
          <span className="target" title="Target repository">
            {repository.path} <code>{repository.mainBranch}</code>
          </span>
        )}
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
          <button onClick={DismissError}>Dismiss</button>
        </p>
      )}
      {selected ? <TaskView taskId={selected} /> : <Home />}
    </div>
  );
}
