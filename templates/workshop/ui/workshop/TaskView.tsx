import { useState, type FormEvent } from "react";
import { SessionTerminal } from "stelisjs/react";
import type { Task } from "../../events/projection.ts";
import { statusLabel } from "./view.ts";
import { useCommands, useStore } from "./store.ts";

type Step = "task" | "implement";

function Prompt({ task }: { task: Task }) {
  const { ImplementTask } = useCommands();
  const [prompt, setPrompt] = useState(task.prompt);
  if (task.status !== "new") return <pre className="prompt">{task.prompt}</pre>;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (prompt.trim()) ImplementTask({ taskId: task.taskId, prompt });
  };
  return (
    <form className="prompt" aria-label="Task" onSubmit={submit}>
      <textarea
        autoFocus
        rows={16}
        value={prompt}
        placeholder="What to build."
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
        }}
      />
      <div className="buttons">
        <button className="primary" type="submit" disabled={!prompt.trim()}>
          Implement
        </button>
      </div>
    </form>
  );
}

function Implementation({ task }: { task: Task }) {
  const run = useStore((state) => (task.runId ? state.runs[task.runId] : undefined));
  if (!task.runId || !run)
    return <p className="muted">{task.status === "new" ? "Not started." : "Starting…"}</p>;
  return (
    <div className="terminal-holder">
      <SessionTerminal runId={task.runId} running={run === "running"} />
    </div>
  );
}

export function TaskView({ taskId }: { taskId: string }) {
  const task = useStore((state) => state.tasks[taskId]);
  const { CloseTaskView } = useCommands();
  const [shown, setShown] = useState<Step>();
  if (!task) return null;
  const step: Step = shown ?? (task.status === "new" ? "task" : "implement");
  return (
    <main className="task-view">
      <header>
        <button onClick={CloseTaskView}>← Tasks</button>
        <strong>{task.title || "New task"}</strong>
        <span className={`status ${task.status}`}>{statusLabel(task)}</span>
        {task.branch && <code>{task.branch}</code>}
      </header>
      <nav className="steps" aria-label="Steps">
        {(["task", "implement"] as const).map((candidate) => (
          <button
            key={candidate}
            aria-current={candidate === step ? "step" : undefined}
            onClick={() => setShown(candidate)}
          >
            {candidate === "task" ? "Task" : "Implement"}
          </button>
        ))}
      </nav>
      {step === "task" ? <Prompt key={task.taskId} task={task} /> : <Implementation task={task} />}
    </main>
  );
}
