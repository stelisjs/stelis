import { describe, expect, it } from "vitest";
import type { Task } from "../events/projection.ts";
import { graphRows, laneCount, layout, LIST } from "../ui/workshop/graph.ts";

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
    expect(rows[1]).toMatchObject({ kind: "commits" });
    expect(laneCount(rows)).toBe(1);
  });

  it("keeps an unmerged task in its own lane above its base", () => {
    const open = task("task-2", { status: "implemented", base: "aaa" });
    const rows = graphRows({ tasks: { "task-2": open } }, [commit("aaa", "Start")]);

    expect(rows.map((row) => row.key)).toEqual(["task-2", "aaa"]);
    expect(rows[0]).toMatchObject({ kind: "task", lane: 1, base: 1 });
  });

  it("reuses lanes so merged tasks never push open rails outward", () => {
    const merged = (n: number) =>
      task(`task-${n}`, {
        status: "merged",
        base: `base-${n}`,
        commit: { sha: `merge-${n}`, merged: `merge-${n}` },
      });
    const planned = task("task-7", {});
    const top = task("task-8", { status: "implemented", base: "merge-3" });
    const lower = task("task-9", { status: "implemented", base: "merge-1" });
    const tasks = Object.fromEntries(
      [merged(1), merged(2), merged(3), planned, top, lower].map((t) => [t.taskId, t]),
    );
    const rows = graphRows({ tasks }, [
      commit("merge-3", "Merge 3"),
      commit("merge-2", "Merge 2"),
      commit("merge-1", "Merge 1"),
    ]);

    expect(rows.map((row) => row.key)).toEqual([
      "task-7",
      "task-8",
      "merge-3",
      "merge-2",
      "task-9",
      "merge-1",
    ]);
    expect(rows[0]).toMatchObject({ lane: 1, base: 2 });
    expect(rows[1]).toMatchObject({ lane: 2, base: 2 });
    expect(rows[4]).toMatchObject({ lane: 1, base: 5 });
    expect(laneCount(rows)).toBe(3);
  });

  it("queues planned tasks one after another on a single dashed rail", () => {
    const first = task("task-1", {});
    const second = task("task-2", {});
    const open = task("task-3", { status: "implemented", base: "aaa" });
    const rows = graphRows({ tasks: { "task-1": first, "task-2": second, "task-3": open } }, [
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["task-2", "task-1", "task-3", "aaa"]);
    expect(rows[0]).toMatchObject({ lane: 1, planned: true, base: 3 });
    expect(rows[1]).toMatchObject({ lane: 1, planned: true, base: 3 });
    expect(rows[2]).toMatchObject({ lane: 2, planned: false, base: 3 });
    expect(laneCount(rows)).toBe(3);
  });

  it("folds a run of plain commits into one row", () => {
    const rows = graphRows({ tasks: {} }, [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows).toEqual([
      {
        kind: "commits",
        key: "ccc",
        commits: [commit("ccc", "Third"), commit("bbb", "Second"), commit("aaa", "First")],
      },
    ]);
  });

  it("joins a task's rail at the row holding its base", () => {
    const open = task("task-2", { status: "implemented", base: "bbb" });
    const rows = graphRows({ tasks: { "task-2": open } }, [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["ccc", "task-2", "bbb"]);
    expect(rows[1]).toMatchObject({ kind: "task", lane: 1, base: 2 });
  });

  it("lists an expanded commit on its own and folds the rest", () => {
    const rows = graphRows(
      { tasks: {} },
      [commit("ccc", "Third"), commit("bbb", "Second"), commit("aaa", "First")],
      new Set(["bbb"]),
    );

    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commits", "ccc"],
      ["commit", "bbb"],
      ["commits", "aaa"],
    ]);
  });

  it("gives a folded row less height than a task", () => {
    const open = task("task-2", { status: "implemented", base: "aaa" });
    const rows = graphRows({ tasks: { "task-2": open } }, [commit("aaa", "Start")]);

    expect(layout(LIST, rows)).toEqual({
      centers: [LIST.row / 2, LIST.row + LIST.tick / 2],
      height: LIST.row + LIST.tick,
    });
  });
});
