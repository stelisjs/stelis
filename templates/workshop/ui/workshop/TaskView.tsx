import { useState, type FormEvent } from "react";
import { SessionTerminal, useShallow } from "stelisjs/react";
import type { Task } from "../../events/projection.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Graph } from "./Graph.tsx";
import { graphRows, laneCount, STRIP } from "./graph.ts";
import { useCommands, useStore } from "./store.ts";
import { statusLabel, tone } from "./view.ts";

type Step = "task" | "implement";

const STATUS: Record<ReturnType<typeof tone>, string> = {
  planned: "",
  active: "bg-rail/10 text-rail",
  done: "bg-done/10 text-done",
  failed: "bg-destructive/10 text-destructive",
};

export function StatusBadge({ task }: { task: Task }) {
  return (
    <Badge variant={task.status === "new" ? "outline" : "secondary"} className={STATUS[tone(task)]}>
      {statusLabel(task)}
    </Badge>
  );
}

function Prompt({ task }: { task: Task }) {
  const { ImplementTask } = useCommands();
  const [prompt, setPrompt] = useState(task.prompt);
  if (task.status !== "new")
    return (
      <pre className="m-0 rounded-lg border bg-card px-3 py-2.5 font-sans text-sm whitespace-pre-wrap">
        {task.prompt}
      </pre>
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (prompt.trim()) ImplementTask({ taskId: task.taskId, prompt });
  };
  return (
    <form aria-label="Task" onSubmit={submit}>
      <Textarea
        autoFocus
        rows={16}
        className="min-h-80 bg-card"
        value={prompt}
        placeholder="What to build."
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
        }}
      />
      <div className="mt-2 flex justify-end">
        <Button type="submit" disabled={!prompt.trim()}>
          Implement
        </Button>
      </div>
    </form>
  );
}

function Exited({ task }: { task: Task }) {
  const { ReopenImplementation } = useCommands();
  const reopen = (newSession: boolean) => ReopenImplementation({ taskId: task.taskId, newSession });
  return (
    <div className="rounded-lg border bg-card px-4 py-3">
      <p className="m-0 mb-3 text-muted-foreground">
        {task.exitCode === 0
          ? "Claude finished."
          : `Claude exited: ${task.reason ?? task.exitCode}.`}
      </p>
      <div className="flex gap-2">
        <Button onClick={() => reopen(false)}>Reopen Claude</Button>
        <Button variant="outline" onClick={() => reopen(true)}>
          New session
        </Button>
      </div>
    </div>
  );
}

function Implementation({ task }: { task: Task }) {
  const run = useStore((state) => (task.runId ? state.runs[task.runId] : undefined));
  if (task.status === "done") return <Exited task={task} />;
  if (!task.runId || !run)
    return (
      <p className="text-muted-foreground">
        {task.status === "new" ? "Not started." : "Starting…"}
      </p>
    );
  return (
    <div className="h-[calc(100vh-180px)] min-h-80 overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.terminal]:h-full">
      <SessionTerminal runId={task.runId} running={run === "running"} />
    </div>
  );
}

function Strip({ selected }: { selected: string }) {
  const { tasks, repository } = useStore(
    useShallow((state) => ({ tasks: state.tasks, repository: state.repository })),
  );
  const { SelectTask } = useCommands();
  const rows = graphRows({ tasks }, repository?.commits ?? []);
  return (
    <aside
      className="no-scrollbar sticky top-4 max-h-[calc(100vh-6rem)] shrink-0 overflow-y-auto p-1"
      aria-label="Tasks and commits"
    >
      <Graph
        rows={rows}
        lanes={laneCount(rows)}
        metrics={STRIP}
        selected={selected}
        onSelect={(taskId) => SelectTask({ taskId })}
      />
    </aside>
  );
}

export function TaskView({ taskId }: { taskId: string }) {
  const task = useStore((state) => state.tasks[taskId]);
  const { CloseTaskView } = useCommands();
  const [shown, setShown] = useState<Step>();
  if (!task) return null;
  const step: Step = shown ?? (task.status === "new" ? "task" : "implement");
  return (
    <main className="flex gap-5 px-6 py-4">
      <Strip selected={taskId} />
      <div className="min-w-0 max-w-4xl flex-1">
        <header className="mb-3 flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={CloseTaskView}>
            ← Tasks
          </Button>
          <strong className="font-medium">{task.title || "New task"}</strong>
          <StatusBadge task={task} />
          {task.branch && (
            <Badge variant="outline" className="font-mono">
              {task.branch}
            </Badge>
          )}
        </header>
        <nav className="mb-3 flex gap-1" aria-label="Steps">
          {(["task", "implement"] as const).map((candidate) => (
            <Button
              key={candidate}
              variant={candidate === step ? "default" : "ghost"}
              size="sm"
              className="rounded-full"
              aria-current={candidate === step ? "step" : undefined}
              onClick={() => setShown(candidate)}
            >
              {candidate === "task" ? "Task" : "Implement"}
            </Button>
          ))}
        </nav>
        {step === "task" ? (
          <Prompt key={task.taskId} task={task} />
        ) : (
          <Implementation task={task} />
        )}
      </div>
    </main>
  );
}
