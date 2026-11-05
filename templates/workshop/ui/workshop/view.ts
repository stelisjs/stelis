import type { Task } from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "failed";

export function tone(task: Task): Tone {
  switch (task.status) {
    case "new":
      return "planned";
    case "implementing":
      return "active";
    case "done":
      return task.exitCode === 0 ? "done" : "failed";
  }
}

export function statusLabel(task: Task): string {
  switch (task.status) {
    case "new":
      return "new";
    case "implementing":
      return task.runId ? "implementing" : "starting";
    case "done":
      return task.exitCode === 0 ? "done" : `exited ${task.exitCode ?? ""}`.trim();
  }
}
