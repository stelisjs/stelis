import { describe, expect, it } from "vitest";
import type { Task } from "../events/projection.ts";
import {
  foldKey,
  graphRows,
  joinLane,
  laneCount,
  layout,
  LIST,
  type Row,
} from "../ui/workshop/graph.ts";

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
      merge: { head: "bbb", sha: "bbb" },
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

  it("reuses lanes so merged tasks never push open rails outward", () => {
    const merged = (n: number) =>
      task(`task-${n}`, {
        status: "merged",
        base: `base-${n}`,
        merge: { head: `merge-${n}`, sha: `merge-${n}` },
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

  it("lists the first of a run of plain commits and folds the rest below it", () => {
    const rows = graphRows({ tasks: {} }, [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows).toEqual([
      { kind: "commit", key: "ccc", commit: commit("ccc", "Third"), task: undefined },
      { kind: "commits", key: "bbb", commits: [commit("bbb", "Second"), commit("aaa", "First")] },
    ]);
  });

  it("lists a lone plain commit without a fold below it", () => {
    const rows = graphRows({ tasks: {} }, [commit("aaa", "First")]);

    expect(rows.map((row) => row.kind)).toEqual(["commit"]);
  });

  it("joins a task's rail at the row holding its base", () => {
    const open = task("task-2", { status: "implemented", base: "bbb" });
    const rows = graphRows({ tasks: { "task-2": open } }, [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commit", "ccc"],
      ["task", "task-2"],
      ["commit", "bbb"],
      ["commits", "aaa"],
    ]);
    expect(rows[1]).toMatchObject({ kind: "task", lane: 1, base: 2 });
  });

  it("lists every commit of a run whose fold is expanded", () => {
    const commits = [commit("ccc", "Third"), commit("bbb", "Second"), commit("aaa", "First")];
    const folded = graphRows({ tasks: {} }, commits);
    const key = foldKey(folded, folded[1]!);
    const rows = graphRows({ tasks: {} }, commits, new Set([key!]));

    expect(key).toBe("bbb");
    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commit", "ccc"],
      ["commit", "bbb"],
      ["commit", "aaa"],
    ]);
    expect(rows.map((row) => foldKey(rows, row))).toEqual(["bbb", "bbb", "bbb"]);
  });

  it("folds a run again when its first commit is clicked", () => {
    const commits = [commit("bbb", "Second"), commit("aaa", "First")];
    const rows = graphRows({ tasks: {} }, commits);

    expect(foldKey(rows, rows[0]!)).toBe("aaa");
  });

  it("has nothing to fold for a landed commit or a lone commit", () => {
    const landed = task("task-1", {
      status: "merged",
      base: "aaa",
      merge: { head: "bbb", sha: "bbb" },
    });
    const rows = graphRows({ tasks: { "task-1": landed } }, [
      commit("bbb", "feat: landed"),
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => foldKey(rows, row))).toEqual([undefined, undefined]);
  });

  it("gives a folded row less height than a task", () => {
    const open = task("task-2", { status: "implemented", base: "bbb" });
    const rows = graphRows({ tasks: { "task-2": open } }, [
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(layout(LIST, rows)).toEqual({
      centers: [LIST.row / 2, LIST.row * 1.5, LIST.row * 2 + LIST.tick / 2],
      height: LIST.row * 2 + LIST.tick,
    });
  });

  it("stacks a subtask above its parent and joins its rail to the parent's lane", () => {
    const parent = task("task-1", { status: "implemented", base: "aaa" });
    const child = task("task-2", { status: "implemented", parent: "task-1", base: "p-1" });
    const planned = task("task-3", { parent: "task-1" });
    const rows = graphRows({ tasks: { "task-1": parent, "task-2": child, "task-3": planned } }, [
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["task-2", "task-3", "task-1", "aaa"]);
    expect(rows[0]).toMatchObject({ lane: 2, base: 2, planned: false });
    expect(rows[1]).toMatchObject({ lane: 3, base: 2, planned: true });
    expect(rows[2]).toMatchObject({ lane: 1, base: 3 });
    expect(joinLane(rows, rows[0] as Row & { kind: "task" })).toBe(1);
    expect(joinLane(rows, rows[2] as Row & { kind: "task" })).toBe(0);
    expect(laneCount(rows)).toBe(4);
  });

  it("puts a subtask of a landed task above its commit", () => {
    const landed = task("task-1", {
      status: "merged",
      base: "aaa",
      merge: { head: "bbb", sha: "bbb" },
    });
    const child = task("task-2", { status: "implemented", parent: "task-1", base: "bbb" });
    const rows = graphRows({ tasks: { "task-1": landed, "task-2": child } }, [
      commit("bbb", "feat: landed"),
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["task-2", "bbb", "aaa"]);
    expect(rows[0]).toMatchObject({ lane: 1, base: 1 });
  });

  it("plans a task on the commit it starts from", () => {
    const planned = task("task-1", { base: "aaa" });
    const rows = graphRows({ tasks: { "task-1": planned } }, [
      commit("bbb", "Later"),
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["bbb", "task-1", "aaa"]);
    expect(rows[1]).toMatchObject({ lane: 1, base: 2, planned: true });
  });
});
