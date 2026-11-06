import { describe, expect, it } from "vitest";
import type { Task } from "../events/projection.ts";
import { graphRows, laneCount } from "../ui/workshop/graph.ts";

const task = (taskId: string, extra: Partial<Task>): Task => ({
  taskId,
  createdAt: `2026-11-06T00:00:0${taskId.slice(-1)}Z`,
  status: "new",
  title: taskId,
  prompt: "",
  ...extra,
});

const commit = (sha: string, subject: string) => ({ sha, subject, at: "2026-11-06T00:00:00Z" });

describe("the graph", () => {
  it("shows a merged task in place of its commit on the trunk", () => {
    const merged = task("task-1", {
      status: "merged",
      base: "aaa",
      commit: { sha: "bbb", merged: "bbb" },
    });
    const rows = graphRows({ tasks: { "task-1": merged } }, [
      commit("bbb", "feat: add a page"),
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["bbb", "aaa"]);
    expect(rows[0]).toMatchObject({ kind: "commit", task: merged });
    expect(rows[1]).toMatchObject({ kind: "commit", task: undefined });
    expect(laneCount(rows)).toBe(1);
  });

  it("keeps an unmerged task in its own lane above its base", () => {
    const open = task("task-2", { status: "implemented", base: "aaa" });
    const rows = graphRows({ tasks: { "task-2": open } }, [commit("aaa", "Start")]);

    expect(rows.map((row) => row.key)).toEqual(["task-2", "aaa"]);
    expect(rows[0]).toMatchObject({ kind: "task", lane: 1, base: 1 });
  });
});
